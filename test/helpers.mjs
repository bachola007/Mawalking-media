// Test helpers: a D1-compatible wrapper around node:sqlite, and a fetch mock.
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));

function norm(v) {
  if (v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  return v;
}

export function makeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const f of readdirSync(join(root, "migrations")).sort()) db.exec(readFileSync(join(root, "migrations", f), "utf8"));
  const stmt = (sql, params = []) => ({
    bind: (...p) => stmt(sql, p.map(norm)),
    async first() {
      return db.prepare(sql).get(...params) ?? null;
    },
    async all() {
      return { results: db.prepare(sql).all(...params), success: true, meta: {} };
    },
    async run() {
      const r = db.prepare(sql).run(...params);
      return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
  });
  return {
    raw: db,
    prepare: (sql) => stmt(sql),
    async batch(list) {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of list) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

/** Replaces global fetch with a router: handlers is [[predicate(url, init), responder(url, init)]]. */
export function mockFetch(handlers) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    calls.push({ url, init });
    for (const [match, respond] of handlers) if (match(url, init)) return respond(url, init);
    throw new Error(`Unexpected fetch in test: ${url}`);
  };
  return calls;
}

export const APP = "https://app.mawalkingradio.app";

export function makeEnv(db, overrides = {}) {
  return {
    DB: db,
    APP_URL: APP,
    STATION_BASE: "https://www.mawalkingradio.app",
    STATION_SHORTCODE: "mawalking_radio",
    STREAM_URL: "https://www.mawalkingradio.app/listen/mawalking_radio/mawalkingRhumba",
    ADMIN_EMAILS: "Owner@Example.com",
    ALERT_EMAIL: "info@mawalkingradio.com",
    EMAIL_FROM: "Mawalking Radio <no-reply@mawalkingradio.app>",
    GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
    VAPID_PUBLIC_KEY: "",
    VAPID_PRIVATE_JWK: "",
    VAPID_SUBJECT: "mailto:info@mawalkingradio.com",
    RESEND_API_KEY: "re_test",
    PUSH_BATCH_SIZE: "2",
    ...overrides,
  };
}

export const ctx = () => {
  const pending = [];
  return { waitUntil: (p) => pending.push(p), pending };
};

export function req(path, { method = "GET", body, cookie, origin = APP, ip = "203.0.113.7" } = {}) {
  const headers = { "cf-connecting-ip": ip };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (origin && method !== "GET") headers.origin = origin;
  return new Request(APP + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
