const MAX_BODY_BYTES = 16_384;

export type JsonResult = { status: number; body: unknown };

export async function readJson(request: Request): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, status: 413, error: "Request is too large." };
  try {
    const body = JSON.parse(text || "{}");
    if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, status: 400, error: "Send a JSON object." };
    return { ok: true, body };
  } catch {
    return { ok: false, status: 400, error: "Body must be valid JSON." };
  }
}

export const respond = ({ status, body }: JsonResult) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export const originOf = (request: Request) => new URL(request.url).origin;
