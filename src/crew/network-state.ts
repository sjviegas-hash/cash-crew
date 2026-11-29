import { kvGet, kvSet } from "@/cash/server/store";
import type { NetworkStore } from "@/network/server/store";

const KEY = "cash-crew:network-store";
const g = globalThis as typeof globalThis & { __networkStore?: NetworkStore };

/** The network engine keeps its state in memory; on Vercel every instance loads and saves it through Redis. */
export async function loadNetworkStore(): Promise<void> {
  const saved = await kvGet<NetworkStore>(KEY);
  if (saved) g.__networkStore = saved;
}

export async function saveNetworkStore(): Promise<void> {
  if (g.__networkStore) await kvSet(KEY, g.__networkStore);
}

export async function withNetworkStore<T>(task: () => Promise<T>): Promise<T> {
  await loadNetworkStore();
  try {
    return await task();
  } finally {
    await saveNetworkStore();
  }
}
