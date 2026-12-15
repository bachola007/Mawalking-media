import type { Env } from "./env";
import type { User } from "./auth";
import { fetchNowPlaying } from "./station";
import { HttpError, audit, b64url, b64urlDecode, clientIp, getSetting, json, now, rateLimit, readJson, setSetting, str } from "./util";

/*
 * Track-change alerts use Web Push with VAPID and NO payload: the push just
 * wakes the service worker, which fetches /api/now-playing and shows the
 * notification. No payload means no per-subscriber encryption, which keeps CPU
 * time tiny (important on the Workers free plan's 10 ms limit).
 */

// Push services we accept subscriptions for (blocks junk endpoints).
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /\.notify\.windows\.com$/,
  /^android\.googleapis\.com$/,
];

export function isAllowedEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

// ---------------- VAPID ----------------

// Cached per Worker instance, keyed by the key itself so a key change takes effect at once.
let signingKey: { jwk: string; key: CryptoKey } | null = null;
const jwtCache = new Map<string, { jwt: string; until: number }>();

async function vapidJwt(env: Env, audience: string): Promise<string> {
  if (!env.VAPID_PRIVATE_JWK) throw new Error("VAPID_PRIVATE_JWK secret is not set");
  const cacheKey = `${env.VAPID_PUBLIC_KEY}|${audience}`;
  const cached = jwtCache.get(cacheKey);
  if (cached && cached.until > now()) return cached.jwt;
  if (!signingKey || signingKey.jwk !== env.VAPID_PRIVATE_JWK) {
    const key = await crypto.subtle.importKey(
      "jwk",
      JSON.parse(env.VAPID_PRIVATE_JWK),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    signingKey = { jwk: env.VAPID_PRIVATE_JWK, key };
  }
  const exp = Math.floor(now() / 1000) + 12 * 3600;
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: audience, exp, sub: env.VAPID_SUBJECT })}`;
  // WebCrypto returns the raw r||s signature, which is exactly what ES256 JWTs use.
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingKey.key, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${b64url(sig)}`;
  jwtCache.set(cacheKey, { jwt, until: now() + 11 * 3600_000 });
  return jwt;
}

export interface PushResult {
  result: "ok" | "gone" | "error";
  status: number; // HTTP status from the push service (0 = request never got a reply)
  reason: string; // the push service's explanation, e.g. Apple's "BadJwtToken"
  host: string;
}

/** Sends one payload-less push and reports exactly what the push service said. */
export async function sendPushDetailed(env: Env, endpoint: string, topic = "now-playing"): Promise<PushResult> {
  const host = (() => {
    try {
      return new URL(endpoint).host;
    } catch {
      return "invalid";
    }
  })();
  try {
    const jwt = await vapidJwt(env, new URL(endpoint).origin);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
        ttl: "300",
        urgency: "normal",
        topic, // a newer alert replaces an undelivered older one
      },
      body: new Uint8Array(0), // empty body; the runtime sets Content-Length: 0 itself
    });
    let reason = "";
    if (!res.ok) {
      const text = (await res.text().catch(() => "")).slice(0, 300);
      try {
        reason = JSON.parse(text).reason || text;
      } catch {
        reason = text;
      }
      console.warn("push failed", res.status, host, reason);
    }
    const result = res.status === 404 || res.status === 410 ? "gone" : res.ok ? "ok" : "error";
    return { result, status: res.status, reason, host };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.warn("push error", host, reason);
    return { result: "error", status: 0, reason, host };
  }
}

/** Sends one payload-less push. Returns "ok", "gone" (subscription expired) or "error". */
export async function sendPush(env: Env, endpoint: string, topic = "now-playing"): Promise<"ok" | "gone" | "error"> {
  return (await sendPushDetailed(env, endpoint, topic)).result;
}

// ---------------- subscribe / unsubscribe ----------------

export async function subscribe(req: Request, env: Env, user: User | null): Promise<Response> {
  await rateLimit(env.DB, `push-sub:ip:${clientIp(req)}`, 20, 3_600_000);
  const b = await readJson<{ endpoint?: string }>(req);
  const endpoint = str(b.endpoint, 1000, "endpoint", true);
  if (!isAllowedEndpoint(endpoint)) throw new HttpError(400, "Unsupported push service");
  await env.DB.prepare(
    "INSERT INTO push_subscriptions (endpoint, user_id, created_at) VALUES (?, ?, ?) " +
      "ON CONFLICT(endpoint) DO UPDATE SET user_id = COALESCE(excluded.user_id, push_subscriptions.user_id)",
  )
    .bind(endpoint, user?.id ?? null, now())
    .run();
  return json({ ok: true });
}

export async function unsubscribe(req: Request, env: Env): Promise<Response> {
  const b = await readJson<{ endpoint?: string }>(req);
  const endpoint = str(b.endpoint, 1000, "endpoint", true);
  await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
  return json({ ok: true });
}

// ---------------- admin ----------------

export async function pushStatus(env: Env): Promise<Response> {
  const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").first<{ n: number }>())!;
  return json({
    enabled: (await getSetting(env.DB, "push_enabled")) !== "0",
    subscribers: n,
    batchSize: batchSize(env),
    lastTrack: await getSetting(env.DB, "last_track_label"),
    lastCheck: Number((await getSetting(env.DB, "last_check_at")) || 0),
    keysSet: !!env.VAPID_PRIVATE_JWK && /^[A-Za-z0-9_-]{80,}$/.test(env.VAPID_PUBLIC_KEY || ""),
  });
}

export async function setPushEnabled(req: Request, env: Env, admin: User): Promise<Response> {
  const b = await readJson<{ enabled?: boolean }>(req);
  await setSetting(env.DB, "push_enabled", b.enabled ? "1" : "0");
  await audit(env.DB, admin.email, b.enabled ? "push-on" : "push-off");
  return json({ ok: true });
}

/** Sends a test alert to the admin's own subscription(s), or to the endpoint they post. */
export async function testPush(req: Request, env: Env, admin: User): Promise<Response> {
  const b = await readJson<{ endpoint?: string }>(req);
  let endpoints: string[] = [];
  if (b.endpoint) {
    const row = await env.DB.prepare("SELECT endpoint FROM push_subscriptions WHERE endpoint = ?").bind(String(b.endpoint)).first<{ endpoint: string }>();
    if (row) endpoints = [row.endpoint];
  }
  if (!endpoints.length) {
    const { results } = await env.DB.prepare("SELECT endpoint FROM push_subscriptions WHERE user_id = ?").bind(admin.id).all<{ endpoint: string }>();
    endpoints = results.map((r) => r.endpoint);
  }
  if (!endpoints.length) throw new HttpError(400, "Turn on track alerts on this device first.");
  const results = await Promise.all(endpoints.map((e) => sendPushDetailed(env, e, "test")));
  const gone = endpoints.filter((_, i) => results[i].result === "gone");
  for (const e of gone) await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(e).run();
  await audit(env.DB, admin.email, "push-test", results.map((r) => `${r.host} ${r.status} ${r.reason}`.trim()).join("; "));
  return json({
    sent: results.filter((r) => r.result === "ok").length,
    total: endpoints.length,
    results: results.map(({ result, status, reason, host }) => ({ result, status, reason, host })),
  });
}

// ---------------- cron: detect track changes and fan out ----------------

function batchSize(env: Env): number {
  const n = Number(env.PUSH_BATCH_SIZE);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 5000) : 35;
}

/**
 * Runs every minute. When the track changes, alerts go out in batches of
 * PUSH_BATCH_SIZE per minute. The cursor rotates through subscribers and keeps
 * its place across tracks, so with more subscribers than one batch everyone
 * still gets alerts in turn (and nobody gets a stale one for a finished song).
 */
export async function runTrackCheck(env: Env): Promise<{ changed: boolean; sent: number }> {
  await setSetting(env.DB, "last_check_at", String(now())); // shows the admin the minute check is running
  const np = await fetchNowPlaying(env, 0); // always fresh for the minute check
  if (!np.track) return { changed: false, sent: 0 };

  const db = env.DB;
  const lastPlay = await getSetting(db, "last_play_id");
  let changed = false;
  if (lastPlay !== np.track.playId) {
    changed = true;
    const { n } = (await db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").first<{ n: number }>())!;
    await db.batch([
      db.prepare("INSERT INTO settings (key, value) VALUES ('last_play_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(np.track.playId),
      db.prepare("INSERT INTO settings (key, value) VALUES ('last_track_label', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(`${np.track.artist} – ${np.track.title}`),
      db.prepare("INSERT INTO settings (key, value) VALUES ('track_sent', '0') ON CONFLICT(key) DO UPDATE SET value = '0'"),
      db.prepare("INSERT INTO settings (key, value) VALUES ('track_total', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(n)),
    ]);
  }

  if ((await getSetting(db, "push_enabled")) === "0") return { changed, sent: 0 };
  const sentSoFar = Number((await getSetting(db, "track_sent")) || 0);
  const total = Number((await getSetting(db, "track_total")) || 0);
  if (sentSoFar >= total) return { changed, sent: 0 };

  const want = Math.min(batchSize(env), total - sentSoFar);
  const cursor = Number((await getSetting(db, "push_cursor")) || 0);
  const first = await db.prepare("SELECT id, endpoint FROM push_subscriptions WHERE id > ? ORDER BY id LIMIT ?").bind(cursor, want).all<{ id: number; endpoint: string }>();
  let batch = first.results;
  if (batch.length < want) {
    const wrap = await db.prepare("SELECT id, endpoint FROM push_subscriptions WHERE id <= ? ORDER BY id LIMIT ?").bind(cursor, want - batch.length).all<{ id: number; endpoint: string }>();
    batch = batch.concat(wrap.results);
  }
  if (!batch.length) return { changed, sent: 0 };

  const results = await Promise.all(batch.map((s) => sendPush(env, s.endpoint)));
  const gone = batch.filter((_, i) => results[i] === "gone").map((s) => s.id);
  const stmts = [
    db.prepare("UPDATE settings SET value = ? WHERE key = 'track_sent'").bind(String(sentSoFar + batch.length)),
    db.prepare("INSERT INTO settings (key, value) VALUES ('push_cursor', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(batch[batch.length - 1].id)),
  ];
  if (gone.length) stmts.push(db.prepare(`DELETE FROM push_subscriptions WHERE id IN (${gone.map(() => "?").join(",")})`).bind(...gone));
  await db.batch(stmts);
  return { changed, sent: results.filter((r) => r === "ok").length };
}

// Exposed for tests.
export const _internal = { b64urlDecode, vapidJwt, resetKeyCache: () => { signingKey = null; jwtCache.clear(); } };
