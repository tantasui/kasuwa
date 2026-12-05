/**
 * Tiny key-value store.
 *  - Redis over TCP when REDIS_URL is set (Brimble Redis or any standard Redis).
 *  - Upstash Redis when UPSTASH_REDIS_REST_URL/TOKEN are set (use this on Vercel).
 *  - Otherwise a JSON file at ./data/db.json (local dev, or a host with a disk).
 */
import { promises as fs } from "node:fs";
import path from "node:path";

type Json = unknown;

interface Kv {
  get<T = Json>(key: string): Promise<T | null>;
  set(key: string, value: Json): Promise<void>;
  /** Append a member to a list stored at key (deduplicated). */
  addToList(key: string, member: string): Promise<void>;
  getList(key: string): Promise<string[]>;
}

class FileKv implements Kv {
  private file = path.join(process.cwd(), "data", "db.json");
  private cache: Record<string, Json> | null = null;
  private writing: Promise<void> = Promise.resolve();

  private async load(): Promise<Record<string, Json>> {
    if (this.cache) return this.cache;
    try {
      this.cache = JSON.parse(await fs.readFile(this.file, "utf8"));
    } catch {
      this.cache = {};
    }
    return this.cache!;
  }
  private async persist() {
    const data = JSON.stringify(this.cache, null, 2);
    this.writing = this.writing.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      await fs.writeFile(this.file, data);
    });
    await this.writing;
  }
  async get<T>(key: string) {
    const db = await this.load();
    return (db[key] as T) ?? null;
  }
  async set(key: string, value: Json) {
    const db = await this.load();
    db[key] = value;
    await this.persist();
  }
  async addToList(key: string, member: string) {
    const db = await this.load();
    const list = (db[key] as string[]) ?? [];
    if (!list.includes(member)) list.push(member);
    db[key] = list;
    await this.persist();
  }
  async getList(key: string) {
    const db = await this.load();
    return (db[key] as string[]) ?? [];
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
  async addToList(key: string, member: string) {
    await (await this.redis()).sadd(key, member);
  }
  async getList(key: string) {
    return (await this.redis()).smembers(key);
  }
}

function makeKv(): Kv {
  if (process.env.REDIS_URL) return new RedisKv();
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) return new UpstashKv();
  return new FileKv();
}

const g = globalThis as unknown as { __kasuwaKv?: Kv };
export const kv: Kv = g.__kasuwaKv ?? (g.__kasuwaKv = makeKv());
