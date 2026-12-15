import type { D1Database, Env } from "./env";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function now(): number {
  return Date.now();
}

// ---------- encoding ----------

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomToken(bytes = 32): string {
  const u8 = new Uint8Array(bytes);
  crypto.getRandomValues(u8);
  return b64url(u8);
}

export async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return b64url(d);
}

/** Constant-time string comparison for equal-length secrets. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// ---------- request helpers ----------

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  const ct = req.headers.get("content-type") || "";
  if (!ct.includes("application/json")) throw new HttpError(415, "Expected JSON");
  const text = await req.text();
  if (text.length > 64_000) throw new HttpError(413, "Request too large");
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== "object") throw new Error();
    return v as T;
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

export function clientIp(req: Request): string {
  // Set by Cloudflare's edge; callers can't forge it.
  return req.headers.get("cf-connecting-ip") || "unknown";
}

/** Blocks cross-site form/fetch posts. Same-origin fetches always send Origin on POST/PUT/DELETE. */
export function checkOrigin(req: Request, env: Env): void {
  if (req.method === "GET" || req.method === "HEAD") return;
  const origin = req.headers.get("origin");
  if (!origin) throw new HttpError(403, "Missing origin");
  const allowed = new Set([new URL(env.APP_URL).origin, new URL(req.url).origin]);
  if (!allowed.has(origin)) throw new HttpError(403, "Cross-site request blocked");
}

export function str(v: unknown, max: number, field: string, required = false): string {
  if (v === undefined || v === null) v = "";
  if (typeof v !== "string") throw new HttpError(400, `${field} must be text`);
  const t = v.trim();
  if (required && !t) throw new HttpError(400, `${field} is required`);
  if (t.length > max) throw new HttpError(400, `${field} must be ${max} characters or fewer`);
  return t;
}

export function isEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 254;
}

// ---------- rate limiting (fixed window, stored in D1) ----------

export async function rateLimit(
  db: D1Database,
  key: string,
  limit: number,
  windowMs: number,
): Promise<void> {
  const t = now();
  const row = await db
    .prepare("SELECT window_start, count FROM rate_limits WHERE key = ?")
    .bind(key)
    .first<{ window_start: number; count: number }>();
  if (!row || t - row.window_start >= windowMs) {
    await db
      .prepare(
        "INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) " +
          "ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1",
      )
      .bind(key, t)
      .run();
    return;
  }
  if (row.count >= limit) {
    const mins = Math.ceil((row.window_start + windowMs - t) / 60_000);
    throw new HttpError(429, `Too many attempts. Please try again in ${mins} minute${mins === 1 ? "" : "s"}.`);
  }
  await db.prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?").bind(key).run();
}

// ---------- audit + settings ----------

export async function audit(db: D1Database, actor: string, action: string, details = ""): Promise<void> {
  await db
    .prepare("INSERT INTO audit_log (at, actor, action, details) VALUES (?, ?, ?, ?)")
    .bind(now(), actor, action, details.slice(0, 500))
    .run();
}

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return r ? r.value : null;
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(key, value)
    .run();
}
