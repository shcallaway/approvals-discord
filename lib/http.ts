export function env(name: string, pattern?: RegExp): string {
  const value = process.env[name];
  if (!value || (pattern && !pattern.test(value)))
    throw new Error(`Missing or invalid ${name}`);
  return value;
}

export const snowflake = /^[1-9]\d{16,19}$/;

export function origin(name: string): string {
  const value = new URL(env(name));
  if (value.protocol !== "https:" || value.href !== `${value.origin}/`)
    throw new Error(`Expected HTTPS origin for ${name}`);
  return value.origin;
}

export function json(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

export async function readBytes(request: Request): Promise<Buffer> {
  const limit = 64 * 1024;
  if (!request.body || Number(request.headers.get("content-length")) > limit)
    throw new Error("Invalid body");
  const reader = request.body.getReader();
  let size = 0;
  const parts: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts, size);
    size += value.length;
    if (size > limit) {
      void reader.cancel();
      throw new Error("Invalid body");
    }
    parts.push(value);
  }
}

export function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function decode(body: Buffer): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
}

export function freshTimestamp(value: string | null): value is string {
  return (
    value !== null &&
    /^(0|[1-9]\d{0,14})$/.test(value) &&
    Math.abs(Date.now() / 1000 - Number(value)) <= 300
  );
}

// The destinations are server configuration, never copied from incoming payloads.
export function remote(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, {
    ...init,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(2400),
  });
}
