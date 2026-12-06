/**
 * The on-site seller assistant (streams AI SDK UI messages).
 * Gate order: assistant switched on → human (Turnstile) → daily budget → per-IP messages.
 */
import { convertToModelMessages, streamText, type UIMessage } from "ai";
import { chatEnabled, chatModel, sellerTools, stopWhen, systemPrompt } from "@/lib/chat";
import {
  SID_COOKIE,
  clientIp,
  isHuman,
  limitMessage,
  newSid,
  overBudget,
  readCookie,
  recordUsage,
  sidCookie,
  takeMessage,
  type LimitKind,
} from "@/lib/chat-guard";
import { r2PublicBase, uploadsEnabled } from "@/lib/r2";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_MESSAGES = 40;

const refuse = (kind: LimitKind, status: number) => Response.json(limitMessage(kind), { status });

/**
 * Keep only photos we uploaded ourselves; cap the history the model sees. Drop earlier
 * reasoning: Anthropic signs each thinking block against the exact system prompt, and ours
 * changes per session (the seller's store), so a replayed block is rejected with
 * "Invalid `signature` in `thinking` block" and every follow-up message fails.
 */
function cleanMessages(messages: UIMessage[]): UIMessage[] {
  const base = r2PublicBase();
  return messages
    .slice(-MAX_MESSAGES)
    .map((m) => ({
      ...m,
      parts: m.parts.filter(
        (p) =>
          p.type !== "reasoning" &&
          (p.type !== "file" || (uploadsEnabled() && m.role === "user" && base !== "" && p.url.startsWith(`${base}/`))),
      ),
    }))
    .filter((m) => m.parts.length > 0);
}

export async function POST(req: Request) {
  if (!chatEnabled()) return refuse("offline", 503);
  let sid = readCookie(req, SID_COOKIE);
  const fresh = !sid;
  if (!(await isHuman(sid))) return refuse("verify", 403);
  sid ??= newSid();
  if (await overBudget()) return refuse("budget", 429);
  const ip = clientIp(req);
  if (!(await takeMessage(ip))) return refuse("messages", 429);

  const body = (await req.json().catch(() => null)) as { messages?: UIMessage[] } | null;
  if (!Array.isArray(body?.messages) || body.messages.length === 0) {
    return Response.json({ error: "No messages." }, { status: 400 });
  }

  const result = streamText({
    model: chatModel(),
    system: await systemPrompt(sid),
    messages: await convertToModelMessages(cleanMessages(body.messages)),
    tools: sellerTools({ sid, ip }),
    stopWhen,
    maxOutputTokens: 800,
    onFinish: ({ totalUsage }) => recordUsage(totalUsage).catch(() => undefined),
  });
  return result.toUIMessageStreamResponse({
    headers: fresh ? { "set-cookie": sidCookie(sid) } : undefined,
    onError: (e) => {
      console.warn("[chat]", e instanceof Error ? e.message : e);
      return "Sorry, something went wrong on my side. Please send that again.";
    },
  });
}
