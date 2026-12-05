/**
 * Tiny key-value store.
 *  - Redis over TCP when REDIS_URL is set (Brimble Redis or any standard Redis).
 *  - Upstash Redis when UPSTASH_REDIS_REST_URL/TOKEN are set (use this on Vercel).
 *  - In memory when KV_MEMORY=1 (tests).
 *  - Otherwise a JSON file at ./data/db.json (local dev, or a host with a disk).
 *
 * `incr` and `setNX` are atomic on Redis/Upstash. The file and memory stores are
 * atomic within one process (each operation reads and writes without awaiting
 * in between), which is all a single local instance needs.
 */
import { promises as fs } from "node:fs";
import path from "node:path";

type Json = unknown;

export interface Kv {
  get<T = Json>(key: string): Promise<T | null>;
  set(key: string, value: Json): Promise<void>;
  del(key: string): Promise<void>;
  /** Atomically add 1 and return the new value (starts at 1). */
  incr(key: string): Promise<number>;
  /** Atomically add `by` (an integer) and return the new value. The expiry is set when the key is created. */
  incrBy(key: string, by: number, ttlSeconds?: number): Promise<number>;
  /** Set only if the key does not exist. Returns true if this call set it. Optional expiry in seconds. */
  setNX(key: string, value: Json, ttlSeconds?: number): Promise<boolean>;
  /** Append a member to a list stored at key (deduplicated). */
  addToList(key: string, member: string): Promise<void>;
  getList(key: string): Promise<string[]>;
}

type Entry = { v: Json; exp?: number };

/** Shared logic for the in-process stores. */
abstract class LocalKv implements Kv {
  protected abstract data(): Promise<Record<string, Entry>>;
  protected abstract persist(): Promise<void>;

  private live(db: Record<string, Entry>, key: string): Entry | undefined {
    const e = db[key];
    if (e && e.exp !== undefined && e.exp <= Date.now()) {
      delete db[key];
      return undefined;
    }
    return e;
  }
  async get<T>(key: string) {
    const db = await this.data();
    return ((this.live(db, key)?.v as T) ?? null) as T | null;
  }
  async set(key: string, value: Json) {
    const db = await this.data();
    db[key] = { v: value };
    await this.persist();
  }
  async del(key: string) {
    const db = await this.data();
    delete db[key];
    await this.persist();
  }
  async incr(key: string) {
    const db = await this.data();
    const n = Number(this.live(db, key)?.v ?? 0) + 1;
    db[key] = { v: n };
    await this.persist();
    return n;
  }
  async incrBy(key: string, by: number, ttlSeconds?: number) {
    const db = await this.data();
    const cur = this.live(db, key);
    const n = Number(cur?.v ?? 0) + by;
    db[key] = { v: n, exp: cur ? cur.exp : ttlSeconds ? Date.now() + ttlSeconds * 1000 : undefined };
    await this.persist();
    return n;
  }
  async setNX(key: string, value: Json, ttlSeconds?: number) {
    const db = await this.data();
    if (this.live(db, key)) return false;
    db[key] = { v: value, exp: ttlSeconds ? Date.now() + ttlSeconds * 1000 : undefined };
    await this.persist();
    return true;
  }
  async addToList(key: string, member: string) {
    const db = await this.data();
    const list = (this.live(db, key)?.v as string[]) ?? [];
    if (!list.includes(member)) list.push(member);
    db[key] = { v: list };
    await this.persist();
  }
  async getList(key: string) {
    const db = await this.data();
    return [...((this.live(db, key)?.v as string[]) ?? [])];
  }
}

export class MemoryKv extends LocalKv {
  private store: Record<string, Entry> = {};
  protected async data() {
    return this.store;
  }
  protected async persist() {}
}

class FileKv extends LocalKv {
  private file = path.join(process.cwd(), "data", "db.json");
  private cache: Record<string, Entry> | null = null;
  private loading: Promise<Record<string, Entry>> | null = null;
  private writing: Promise<void> = Promise.resolve();

  protected async data() {
    if (this.cache) return this.cache;
    this.loading ??= (async () => {
      let raw: Record<string, unknown> = {};
      try {
        raw = JSON.parse(await fs.readFile(this.file, "utf8"));
      } catch {
        /* first run */
      }
      // Older files stored bare values; wrap them.
      const db: Record<string, Entry> = {};
      for (const [k, v] of Object.entries(raw)) {
        db[k] = v && typeof v === "object" && "v" in (v as object) ? (v as Entry) : { v };
      }
      this.cache = db;
      return db;
    })();
    return this.loading;
  }
  protected async persist() {
    const snapshot = JSON.stringify(this.cache, null, 2);
    this.writing = this.writing.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await fs.writeFile(this.file, snapshot);
    });
    await this.writing;
  }
}

class UpstashKv implements Kv {
  private client: import("@upstash/redis").Redis | null = null;
  private async redis() {
    if (!this.client) {
      const { Redis } = await import("@upstash/redis");
      this.client = new Redis({
        url: process.env.UPSTASH_REDIS_REST_URL!,
        token: process.env.UPSTASH_REDIS_REST_TOKEN!,
      });
    }
    return this.client;
  }
  async get<T>(key: string) {
    return ((await (await this.redis()).get<T>(key)) ?? null) as T | null;
  }
  async set(key: string, value: Json) {
    await (await this.redis()).set(key, value);
  }
  async del(key: string) {
    await (await this.redis()).del(key);
  }
  async incr(key: string) {
    return (await this.redis()).incr(key);
  }
  async incrBy(key: string, by: number, ttlSeconds?: number) {
    const r = await this.redis();
    const n = await r.incrby(key, by);
    if (ttlSeconds && n === by) await r.expire(key, ttlSeconds);
    return n;
  }
  async setNX(key: string, value: Json, ttlSeconds?: number) {
    const r = await (await this.redis()).set(key, value, ttlSeconds ? { nx: true, ex: ttlSeconds } : { nx: true });
    return r === "OK";
  }
  async addToList(key: string, member: string) {
    await (await this.redis()).sadd(key, member);
  }
  async getList(key: string) {
    return (await (await this.redis()).smembers(key)) as string[];
  }
}

/** Plain Redis. Values are stored as JSON strings; lists are Redis sets, as with Upstash. */
class RedisKv implements Kv {
  private client: import("ioredis").Redis | null = null;
  private async redis() {
    if (!this.client) {
      // The Next server bundle can hand back the CommonJS module wrapped in `default`.
      const mod = (await import("ioredis")) as unknown as {
        Redis?: typeof import("ioredis").Redis;
        default?: typeof import("ioredis").Redis & { Redis?: typeof import("ioredis").Redis };
      };
      const Redis = mod.Redis ?? mod.default?.Redis ?? mod.default;
      if (typeof Redis !== "function") throw new Error("ioredis did not load");
      this.client = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 3 });
      this.client.on("error", (e) => console.error(`[kv] Redis: ${e.message}`));
    }
    return this.client;
  }
  async get<T>(key: string) {
    const raw = await (await this.redis()).get(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  }
  async set(key: string, value: Json) {
    await (await this.redis()).set(key, JSON.stringify(value));
  }
  async del(key: string) {
    await (await this.redis()).del(key);
  }
  async incr(key: string) {
    return (await this.redis()).incr(key);
  }
  async incrBy(key: string, by: number, ttlSeconds?: number) {
    const r = await this.redis();
    const n = await r.incrby(key, by);
    if (ttlSeconds && n === by) await r.expire(key, ttlSeconds);
    return n;
  }
  async setNX(key: string, value: Json, ttlSeconds?: number) {
    const r = ttlSeconds
      ? await (await this.redis()).set(key, JSON.stringify(value), "EX", ttlSeconds, "NX")
      : await (await this.redis()).set(key, JSON.stringify(value), "NX");
    return r === "OK";
  }
  async addToList(key: string, member: string) {
    await (await this.redis()).sadd(key, member);
  }
  async getList(key: string) {
    return (await this.redis()).smembers(key);
  }
}

function makeKv(): Kv {
  if (process.env.KV_MEMORY === "1") return new MemoryKv();
  if (process.env.REDIS_URL) return new RedisKv();
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) return new UpstashKv();
  return new FileKv();
}

const g = globalThis as unknown as { __kasuwaKv?: Kv };
export const kv: Kv = g.__kasuwaKv ?? (g.__kasuwaKv = makeKv());

/**
 * Run `fn` only if no one else holds `name`. Returns undefined when the lock is taken.
 * The TTL frees the lock if a process dies mid-run.
 */
export async function withLock<T>(name: string, ttlSeconds: number, fn: () => Promise<T>): Promise<T | undefined> {
  const key = `lock:${name}`;
  if (!(await kv.setNX(key, Date.now(), ttlSeconds))) return undefined;
  try {
    return await fn();
  } finally {
    await kv.del(key);
  }
}
