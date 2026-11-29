import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Append-only event stores for the demo.
 * - Local: JSON Lines in `.data/` (git-ignored) or CASH_CREW_DATA_DIR; survives refresh and restart.
 * - Vercel with Upstash/KV (KV_REST_API_URL + KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL + _TOKEN):
 *   a Redis list per store, shared by every function instance.
 * - Vercel without Redis: /tmp, which is per instance and temporary (the UI says so).
 */
export interface JsonlStore<T> {
  list(): Promise<T[]>;
  append(item: T): Promise<void>;
  clear(): Promise<number>;
  /** Atomically claim an id across instances; false if it was already claimed. */
  claim?(id: string): Promise<boolean>;
}

export interface StorageInfo {
  kind: "redis" | "file";
  persistent: boolean;
}

function redisConfig() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

export function storageInfo(): StorageInfo {
  if (redisConfig()) return { kind: "redis", persistent: true };
  return { kind: "file", persistent: !process.env.VERCEL || Boolean(process.env.CASH_CREW_DATA_DIR) };
}

export function dataDir(): string {
  if (process.env.CASH_CREW_DATA_DIR) return process.env.CASH_CREW_DATA_DIR;
  return process.env.VERCEL ? "/tmp/cash-crew" : path.join(/*turbopackIgnore: true*/ process.cwd(), ".data");
}

function fileStore<T>(fileName: string): JsonlStore<T> {
  const file = () => path.join(/*turbopackIgnore: true*/ dataDir(), fileName);
  return {
    async list() {
      let text: string;
      try {
        text = await fs.readFile(file(), "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
      return text
        .split("\n")
        .filter((line) => line.trim())
        .flatMap((line) => {
          try {
            return [JSON.parse(line) as T];
          } catch {
            console.warn(`Skipping an unreadable line in ${file()}`);
            return [];
          }
        });
    },
    async append(item) {
      await fs.mkdir(dataDir(), { recursive: true });
      await fs.appendFile(file(), `${JSON.stringify(item)}\n`, "utf8");
    },
    async clear() {
      const count = (await this.list()).length;
      await fs.rm(file(), { force: true });
      return count;
    },
  };
}

async function redis<R>(cfg: { url: string; token: string }, command: (string | number)[]): Promise<R> {
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => ({}))) as { result?: R; error?: string };
  if (!res.ok || body.error) throw new Error(`Redis ${command[0]} failed: ${body.error ?? `HTTP ${res.status}`}`);
  return body.result as R;
}

function redisStore<T>(cfg: { url: string; token: string }, key: string): JsonlStore<T> {
  return {
    async list() {
      return (await redis<string[]>(cfg, ["LRANGE", key, 0, -1])).map((s) => JSON.parse(s) as T);
    },
    async append(item) {
      await redis(cfg, ["RPUSH", key, JSON.stringify(item)]);
    },
    async clear() {
      const count = await redis<number>(cfg, ["LLEN", key]);
      await redis(cfg, ["DEL", key, `${key}:ids`]);
      return count;
    },
    async claim(id) {
      return (await redis<number>(cfg, ["SADD", `${key}:ids`, id])) === 1;
    },
  };
}

/** Pick the store for this environment at call time, so tests and deployments can switch by env. */
export function eventStore<T>(name: string): JsonlStore<T> {
  const pick = () => {
    const cfg = redisConfig();
    return cfg ? redisStore<T>(cfg, `cash-crew:${name}`) : fileStore<T>(`${name}.jsonl`);
  };
  return {
    list: () => pick().list(),
    append: (item) => pick().append(item),
    clear: () => pick().clear(),
    claim: (id) => pick().claim?.(id) ?? Promise.resolve(true),
  };
}

/** Kept for tests that read the local file directly. */
export { fileStore };

const globalLocks = globalThis as typeof globalThis & { __cashCrewLocks?: Map<string, Promise<unknown>> };
const locks = (globalLocks.__cashCrewLocks ??= new Map());

/** Run read-check-write sequences one at a time per key within this process. */
export function withLock<R>(key: string, task: () => Promise<R>): Promise<R> {
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(task);
  locks.set(key, run.catch(() => undefined));
  return run;
}

/** JSON blob helpers for shared state on Vercel; no-ops without Redis (one local process holds the state). */
export async function kvGet<T>(key: string): Promise<T | null> {
  const cfg = redisConfig();
  if (!cfg) return null;
  const raw = await redis<string | null>(cfg, ["GET", key]);
  return raw ? (JSON.parse(raw) as T) : null;
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  const cfg = redisConfig();
  if (cfg) await redis(cfg, ["SET", key, JSON.stringify(value)]);
}
