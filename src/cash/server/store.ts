import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Small append-only JSON Lines store for the local demo. Data lives in `.data/` (git-ignored) or
 * CASH_CREW_DATA_DIR, so agreements survive a page refresh and an app restart. Swap this adapter
 * for a database in production.
 */
export interface JsonlStore<T> {
  list(): Promise<T[]>;
  append(item: T): Promise<void>;
  clear(): Promise<number>;
}

export function dataDir(): string {
  return process.env.CASH_CREW_DATA_DIR ?? path.join(/*turbopackIgnore: true*/ process.cwd(), ".data");
}

export function fileStore<T>(fileName: string): JsonlStore<T> {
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

const globalLocks = globalThis as typeof globalThis & { __cashCrewLocks?: Map<string, Promise<unknown>> };
const locks = (globalLocks.__cashCrewLocks ??= new Map());

/** Run read-check-write sequences one at a time per key, so concurrent duplicates can't both be written. */
export function withLock<R>(key: string, task: () => Promise<R>): Promise<R> {
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(task);
  locks.set(key, run.catch(() => undefined));
  return run;
}
