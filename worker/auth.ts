import type { Env } from "./env";
import { sendEmail } from "./email";
import {
  HttpError,
  audit,
  b64urlDecode,
  clientIp,
  isEmail,
  now,
  randomToken,
  rateLimit,
  readJson,
  safeEqual,
  sha256,
  str,
} from "./util";

export const SESSION_COOKIE = "mw_session";
const SESSION_DAYS = 30;
const CODE_MINUTES = 10;
const MAX_CODE_ATTEMPTS = 5;

export interface User {
  id: number;
  email: string;
  name: string;
  isAdmin: boolean;
}

export function adminEmails(env: Env): Set<string> {
  return new Set(
    (env.ADMIN_EMAILS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

// ---------------- sessions ----------------

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

export async function currentUser(req: Request, env: Env): Promise<User | null> {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const row = await env.DB.prepare(
    "SELECT u.id, u.email, u.name, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
  )
    .bind(await sha256(token))
    .first<{ id: number; email: string; name: string; expires_at: number }>();
  if (!row || row.expires_at < now()) return null;
  return { id: row.id, email: row.email, name: row.name, isAdmin: adminEmails(env).has(row.email) };
}

export async function requireUser(req: Request, env: Env): Promise<User> {
  const u = await currentUser(req, env);
  if (!u) throw new HttpError(401, "Please sign in first.");
  return u;
}

export async function requireAdmin(req: Request, env: Env): Promise<User> {
  const u = await requireUser(req, env);
  if (!u.isAdmin) throw new HttpError(403, "Admins only.");
  return u;
}

function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

async function startSession(env: Env, userId: number): Promise<string> {
  const token = randomToken(32);
  const t = now();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), userId, t, t + SESSION_DAYS * 86_400_000)
    .run();
  // Opportunistic cleanup of expired rows.
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(t).run();
  return sessionCookie(token, SESSION_DAYS * 86_400);
}

async function upsertUser(env: Env, email: string, name: string, googleSub: string | null): Promise<number> {
  const t = now();
  const existing = await env.DB.prepare("SELECT id, name, google_sub FROM users WHERE email = ?")
    .bind(email)
    .first<{ id: number; name: string; google_sub: string | null }>();
  if (existing) {
    await env.DB.prepare(
      "UPDATE users SET last_login = ?, name = CASE WHEN name = '' THEN ? ELSE name END, google_sub = COALESCE(google_sub, ?) WHERE id = ?",
    )
      .bind(t, name, googleSub, existing.id)
      .run();
    return existing.id;
  }
  const r = await env.DB.prepare(
    "INSERT INTO users (email, name, google_sub, created_at, last_login) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(email, name, googleSub, t, t)
    .run();
  return Number(r.meta.last_row_id);
}

export async function logout(req: Request, env: Env): Promise<Response> {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return new Response(JSON.stringify({ ok: true }), {
    headers: { "content-type": "application/json", "set-cookie": sessionCookie("", 0) },
  });
}

function signedIn(cookie: string, user: User): Response {
  return new Response(JSON.stringify({ user }), {
    headers: { "content-type": "application/json", "set-cookie": cookie, "cache-control": "no-store" },
  });
}

// ---------------- Google sign-in ----------------
// The browser gets an ID token from Google Identity Services and posts it here.
// We verify the RS256 signature against Google's published keys, then the claims.

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}
let jwksCache: { keys: Jwk[]; until: number } | null = null;

async function googleKeys(): Promise<Jwk[]> {
  if (jwksCache && jwksCache.until > now()) return jwksCache.keys;
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!res.ok) throw new HttpError(502, "Could not reach Google. Please try again.");
  const body = (await res.json()) as { keys: Jwk[] };
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") || "")?.[1] || 3600);
  jwksCache = { keys: body.keys, until: now() + maxAge * 1000 };
  return body.keys;
}

export async function verifyGoogleIdToken(
  idToken: string,
  clientId: string,
  keys?: Jwk[],
): Promise<{ sub: string; email: string; name: string }> {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new HttpError(400, "Invalid Google token");
  const dec = (s: string) => JSON.parse(new TextDecoder().decode(b64urlDecode(s)));
  let header: { alg: string; kid: string };
  let payload: Record<string, unknown>;
  try {
    header = dec(parts[0]);
    payload = dec(parts[1]);
  } catch {
    throw new HttpError(400, "Invalid Google token");
  }
  if (header.alg !== "RS256") throw new HttpError(400, "Invalid Google token");
  const jwk = (keys || (await googleKeys())).find((k) => k.kid === header.kid);
  if (!jwk) throw new HttpError(401, "Google sign-in key not recognized. Please try again.");
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlDecode(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!ok) throw new HttpError(401, "Google sign-in could not be verified.");

  const nowSec = Math.floor(now() / 1000);
  if (payload.iss !== "accounts.google.com" && payload.iss !== "https://accounts.google.com")
    throw new HttpError(401, "Google sign-in could not be verified.");
  if (payload.aud !== clientId) throw new HttpError(401, "Google sign-in is for a different app.");
  if (typeof payload.exp !== "number" || payload.exp < nowSec - 60)
    throw new HttpError(401, "Google sign-in expired. Please try again.");
  if (payload.email_verified !== true || typeof payload.email !== "string")
    throw new HttpError(401, "Your Google email address isn't verified.");
  return {
    sub: String(payload.sub),
    email: payload.email.toLowerCase(),
    name: typeof payload.name === "string" ? payload.name.slice(0, 100) : "",
  };
}

export async function googleSignIn(req: Request, env: Env): Promise<Response> {
  if (!env.GOOGLE_CLIENT_ID) throw new HttpError(503, "Google sign-in isn't set up yet.");
  await rateLimit(env.DB, `google:ip:${clientIp(req)}`, 30, 3_600_000);
  const body = await readJson<{ credential?: string }>(req);
  const token = str(body.credential, 4000, "credential", true);
  const g = await verifyGoogleIdToken(token, env.GOOGLE_CLIENT_ID);
  const id = await upsertUser(env, g.email, g.name, g.sub);
  await audit(env.DB, g.email, "sign-in", "google");
  const cookie = await startSession(env, id);
  return signedIn(cookie, { id, email: g.email, name: g.name, isAdmin: adminEmails(env).has(g.email) });
}

// ---------------- Email code sign-in ----------------

async function codeHash(email: string, code: string): Promise<string> {
  return sha256(`${email}:${code}`);
}

export async function emailStart(req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
  const body = await readJson<{ email?: string }>(req);
  const email = str(body.email, 254, "Email", true).toLowerCase();
  if (!isEmail(email)) throw new HttpError(400, "Please enter a valid email address.");

  // Limits: 3 codes per address per 15 min, 10 per IP per hour.
  await rateLimit(env.DB, `email-start:addr:${email}`, 3, 15 * 60_000);
  await rateLimit(env.DB, `email-start:ip:${clientIp(req)}`, 10, 3_600_000);

  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  const code = String(n[0] % 1_000_000).padStart(6, "0");
  await env.DB.prepare(
    "INSERT INTO email_codes (email, code_hash, expires_at, attempts) VALUES (?, ?, ?, 0) " +
      "ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0",
  )
    .bind(email, await codeHash(email, code), now() + CODE_MINUTES * 60_000)
    .run();

  const sent = sendEmail(env, {
    to: email,
    subject: `${code} is your Mawalking Radio sign-in code`,
    html:
      `<p>Your Mawalking Radio sign-in code is:</p>` +
      `<p style="font-size:28px;font-weight:bold;letter-spacing:4px">${code}</p>` +
      `<p>It expires in ${CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.</p>`,
    text: `Your Mawalking Radio sign-in code is ${code}. It expires in ${CODE_MINUTES} minutes.`,
  });
  // Wait for the send so the user hears about a failure, but don't leak whether the address has an account.
  const ok = await sent;
  if (!ok) throw new HttpError(502, "We couldn't send the email right now. Please try Google sign-in or try again later.");
  void ctx;
  return Response.json({ ok: true });
}

export async function emailVerify(req: Request, env: Env): Promise<Response> {
  const body = await readJson<{ email?: string; code?: string }>(req);
  const email = str(body.email, 254, "Email", true).toLowerCase();
  const code = str(body.code, 12, "Code", true).replace(/\s/g, "");
  await rateLimit(env.DB, `email-verify:ip:${clientIp(req)}`, 30, 3_600_000);

  const row = await env.DB.prepare("SELECT code_hash, expires_at, attempts FROM email_codes WHERE email = ?")
    .bind(email)
    .first<{ code_hash: string; expires_at: number; attempts: number }>();
  if (!row || row.expires_at < now()) throw new HttpError(400, "That code has expired. Please request a new one.");
  if (row.attempts >= MAX_CODE_ATTEMPTS) throw new HttpError(429, "Too many wrong codes. Please request a new one.");

  if (!/^\d{6}$/.test(code) || !safeEqual(await codeHash(email, code), row.code_hash)) {
    await env.DB.prepare("UPDATE email_codes SET attempts = attempts + 1 WHERE email = ?").bind(email).run();
    throw new HttpError(400, "That code isn't right. Please check it and try again.");
  }
  await env.DB.prepare("DELETE FROM email_codes WHERE email = ?").bind(email).run();
  const id = await upsertUser(env, email, "", null);
  const user = await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(id).first<{ name: string }>();
  await audit(env.DB, email, "sign-in", "email code");
  const cookie = await startSession(env, id);
  return signedIn(cookie, { id, email, name: user?.name || "", isAdmin: adminEmails(env).has(email) });
}
