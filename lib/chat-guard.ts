/**
 * Cost and abuse limits for the on-site seller chat:
 *  - a Cloudflare Turnstile check before the first message (when configured),
 *  - per-IP daily limits on messages and new stores,
 *  - a global daily LLM budget, estimated from token usage.
 * Counters live in KV under day-stamped keys that expire after two days.
 */
import { config } from "./config";
import { kv } from "./db";

export const MESSAGES_PER_IP_PER_DAY = Number(process.env.CHAT_MESSAGES_PER_IP_PER_DAY || 40);
export const STORES_PER_IP_PER_DAY = Number(process.env.CHAT_STORES_PER_IP_PER_DAY || 3);
export const UPLOADS_PER_IP_PER_DAY = Number(process.env.CHAT_UPLOADS_PER_IP_PER_DAY || 20);
const TWO_DAYS = 2 * 86_400;

export const SID_COOKIE = "msa_sid";
const HUMAN_TTL = 86_400; // a Turnstile pass lasts a day

const day = (now = new Date()) => now.toISOString().slice(0, 10);

/** The caller's IP, as set by the proxy in front of the app. */
export function clientIp(req: Request): string {
  const h = req.headers;
  return (
    h.get("cf-connecting-ip") ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-real-ip") ||
    "unknown"
  );
}

export type LimitKind = "messages" | "stores" | "uploads" | "budget" | "verify" | "offline";

/** What the chat shows when a limit is hit: a friendly line, plus the MCP way in. */
export function limitMessage(kind: LimitKind): { error: string; kind: LimitKind; mcp: string } {
  const text: Record<LimitKind, string> = {
    messages: "You’ve sent a lot of messages today, so the assistant needs a rest. Come back tomorrow and pick up where you left off.",
    stores: `You’ve opened ${STORES_PER_IP_PER_DAY} stores from here today, which is the daily limit.`,
    uploads: "That’s the photo limit for today. You can paste a link to a photo instead.",
    budget: "The assistant is very busy today and has reached its daily limit.",
    verify: "Please complete the quick human check first.",
    offline: "The on-site assistant isn’t switched on right now.",
  };
  const mcp = `${config.publicUrl}/mcp`;
  return { error: `${text[kind]} You can also use MyShop AI from Claude via MCP: ${mcp}`, kind, mcp };
}

// ─── Per-IP counters ─────────────────────────────────────────────────────

/** Count one message. Returns false once the IP is over today's limit. */
export async function takeMessage(ip: string): Promise<boolean> {
  return (await kv.incrBy(`chat:rl:msg:${ip}:${day()}`, 1, TWO_DAYS)) <= MESSAGES_PER_IP_PER_DAY;
}

export async function takeUpload(ip: string): Promise<boolean> {
  return (await kv.incrBy(`chat:rl:upload:${ip}:${day()}`, 1, TWO_DAYS)) <= UPLOADS_PER_IP_PER_DAY;
}

/** Whether this IP may open another store today (checked before, counted after a success). */
export async function canCreateStore(ip: string): Promise<boolean> {
  return Number((await kv.get<number>(`chat:rl:store:${ip}:${day()}`)) ?? 0) < STORES_PER_IP_PER_DAY;
}

export async function noteStoreCreated(ip: string): Promise<void> {
  await kv.incrBy(`chat:rl:store:${ip}:${day()}`, 1, TWO_DAYS);
}

// ─── Global budget ───────────────────────────────────────────────────────

const budgetUsd = () => Number(process.env.LLM_DAILY_BUDGET_USD || 5);

/** USD per million tokens. Defaults are deliberately on the high side; override with the env vars. */
function prices(): { input: number; output: number } {
  const google = (process.env.LLM_PROVIDER || "").trim().toLowerCase() === "google";
  return {
    input: Number(process.env.LLM_PRICE_INPUT_PER_MTOK || (google ? 0.5 : 1)),
    output: Number(process.env.LLM_PRICE_OUTPUT_PER_MTOK || (google ? 3 : 5)),
  };
}

/** Estimated cost of one response, in millionths of a dollar. */
export function costMicroUsd(usage: { inputTokens?: number; outputTokens?: number }): number {
  const p = prices();
  return Math.ceil((usage.inputTokens ?? 0) * p.input + (usage.outputTokens ?? 0) * p.output);
}

export async function recordUsage(usage: { inputTokens?: number; outputTokens?: number }): Promise<void> {
  const cost = costMicroUsd(usage);
  if (cost > 0) await kv.incrBy(`chat:spend:${day()}`, cost, TWO_DAYS);
}

export async function spentTodayUsd(): Promise<number> {
  return Number((await kv.get<number>(`chat:spend:${day()}`)) ?? 0) / 1e6;
}

export async function overBudget(): Promise<boolean> {
  return (await spentTodayUsd()) >= budgetUsd();
}

// ─── Turnstile + session ─────────────────────────────────────────────────

export const turnstileEnabled = () => !!(process.env.TURNSTILE_SITE_KEY && process.env.TURNSTILE_SECRET);

export async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  if (!turnstileEnabled()) return true;
  const body = new URLSearchParams({ secret: process.env.TURNSTILE_SECRET!, response: token });
  if (ip !== "unknown") body.set("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body,
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const data = (await res?.json().catch(() => null)) as { success?: boolean } | null;
  return !!data?.success;
}

export async function markHuman(sid: string): Promise<void> {
  await kv.set(`chat:human:${sid}`, Date.now() + HUMAN_TTL * 1000);
}

export async function isHuman(sid: string | undefined): Promise<boolean> {
  if (!turnstileEnabled()) return true;
  if (!sid) return false;
  const until = await kv.get<number>(`chat:human:${sid}`);
  return !!until && until > Date.now();
}

export function readCookie(req: Request, name: string): string | undefined {
  const m = req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([A-Za-z0-9_-]+)`));
  return m?.[1];
}

export function newSid(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
}

export function sidCookie(sid: string): string {
  const secure = config.publicUrl.startsWith("https://") ? "; Secure" : "";
  return `${SID_COOKIE}=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86_400}${secure}`;
}

// ─── The seller's store for this chat session (server-side only) ─────────

export type SellerSession = { slug: string; token: string };

export async function getSellerSession(sid: string): Promise<SellerSession | null> {
  return kv.get<SellerSession>(`chat:seller:${sid}`);
}

export async function setSellerSession(sid: string, s: SellerSession): Promise<void> {
  await kv.set(`chat:seller:${sid}`, s);
}

/** Forget this chat's store, so the next conversation can open a new one. The store itself is untouched. */
export async function clearSellerSession(sid: string): Promise<void> {
  await kv.del(`chat:seller:${sid}`);
}
