import type { NetworkSnapshot } from "../server/service";

export type ApiResult<T = Record<string, unknown>> = { ok: boolean; status: number; body: T & { error?: string; message?: string; snapshot?: NetworkSnapshot } };

async function send<T = Record<string, unknown>>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, { ...init, headers: { "content-type": "application/json" }, cache: "no-store" });
    return { ok: res.ok, status: res.status, body: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0, body: { error: "The Network server could not be reached." } as T & { error: string } };
  }
}

const post = <T = Record<string, unknown>>(url: string, body: unknown) => send<T>(url, { method: "POST", body: JSON.stringify(body) });

export const api = {
  state: () => send<NetworkSnapshot>("/network/api/state"),
  negotiation: <T = Record<string, unknown>>(body: Record<string, unknown>) => post<T>("/network/api/negotiations", body),
  workflow: (body: Record<string, unknown>) => post("/network/api/workflows", body),
  demo: (body: Record<string, unknown>) => post("/network/api/demo", body),
  nearby: <T>(query: string) => send<T>(`/network/api/nearby?${query}`),
};

export type Runner = (fn: () => Promise<ApiResult>, options?: { quiet?: boolean }) => Promise<ApiResult>;
