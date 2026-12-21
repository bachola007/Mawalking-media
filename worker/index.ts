import type { Env, ExecutionContext } from "./env";
import { currentUser, emailStart, emailVerify, googleSignIn, logout, requireAdmin, requireUser } from "./auth";
import { pushStatus, runTrackCheck, setPushEnabled, subscribe, testPush, unsubscribe } from "./push";
import { nowPlayingResponse, scheduleResponse } from "./station";
import {
  AMENITIES,
  VENUE_TYPES,
  adminDelete,
  adminList,
  adminSetStatus,
  adminUpdate,
  getApproved,
  listApproved,
  mySubmissions,
  submitRequest,
  submitVenue,
} from "./venues";
import { HttpError, checkOrigin, json } from "./util";

async function handleApi(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const m = req.method;
  checkOrigin(req, env);

  // ---- public ----
  if (m === "GET" && path === "/api/config")
    return json(
      {
        googleClientId: env.GOOGLE_CLIENT_ID || "",
        vapidPublicKey: env.VAPID_PUBLIC_KEY || "",
        streamUrl: env.STREAM_URL,
        hlsUrl: env.HLS_URL || "",
        amenities: AMENITIES,
        venueTypes: VENUE_TYPES,
      },
      { headers: { "cache-control": "public, max-age=300" } },
    );
  if (m === "GET" && path === "/api/now-playing") return nowPlayingResponse(env);
  if (m === "GET" && path === "/api/schedule") return scheduleResponse(env);
  if (m === "GET" && path === "/api/venues") return listApproved(req, env);
  const venueMatch = /^\/api\/venues\/([\w-]{1,64})$/.exec(path);
  if (m === "GET" && venueMatch) return getApproved(env, venueMatch[1]);

  // ---- auth ----
  if (m === "GET" && path === "/api/me") return json({ user: await currentUser(req, env) });
  if (m === "POST" && path === "/api/auth/google") return googleSignIn(req, env);
  if (m === "POST" && path === "/api/auth/email/start") return emailStart(req, env, ctx);
  if (m === "POST" && path === "/api/auth/email/verify") return emailVerify(req, env);
  if (m === "POST" && path === "/api/auth/logout") return logout(req, env);

  // ---- push (signing in is optional for alerts) ----
  if (m === "POST" && path === "/api/push/subscribe") return subscribe(req, env, await currentUser(req, env));
  if (m === "POST" && path === "/api/push/unsubscribe") return unsubscribe(req, env);

  // ---- signed-in ----
  if (m === "POST" && path === "/api/venues") return submitVenue(req, env, ctx, await requireUser(req, env));
  if (m === "GET" && path === "/api/my/venues") return mySubmissions(env, await requireUser(req, env));
  if (m === "POST" && path === "/api/requests") return submitRequest(req, env, await requireUser(req, env));

  // ---- admin ----
  if (path.startsWith("/api/admin/")) {
    const admin = await requireAdmin(req, env);
    if (m === "GET" && path === "/api/admin/venues") return adminList(req, env);
    const a = /^\/api\/admin\/venues\/([\w-]{1,64})(?:\/(approve|reject))?$/.exec(path);
    if (a && m === "POST" && a[2]) return adminSetStatus(env, admin, a[1], a[2] === "approve" ? "approved" : "rejected");
    if (a && m === "PUT" && !a[2]) return adminUpdate(req, env, admin, a[1]);
    if (a && m === "DELETE" && !a[2]) return adminDelete(env, admin, a[1]);
    if (m === "GET" && path === "/api/admin/requests") {
      const { results } = await env.DB.prepare(
        "SELECT r.id, r.kind, r.text, r.created_at AS createdAt, r.handled, u.email FROM song_requests r LEFT JOIN users u ON u.id = r.user_id ORDER BY r.created_at DESC LIMIT 200",
      ).all();
      return json(results);
    }
    const h = /^\/api\/admin\/requests\/(\d+)\/handled$/.exec(path);
    if (h && m === "POST") {
      await env.DB.prepare("UPDATE song_requests SET handled = 1 WHERE id = ?").bind(Number(h[1])).run();
      return json({ ok: true });
    }
    if (m === "GET" && path === "/api/admin/audit") {
      const { results } = await env.DB.prepare("SELECT id, at, actor, action, details FROM audit_log ORDER BY id DESC LIMIT 200").all();
      return json(results);
    }
    if (m === "GET" && path === "/api/admin/push") return pushStatus(env);
    if (m === "POST" && path === "/api/admin/push") return setPushEnabled(req, env, admin);
    if (m === "POST" && path === "/api/admin/push/test") return testPush(req, env, admin);
    if (m === "POST" && path === "/api/admin/push/check") return json(await runTrackCheck(env));
  }

  throw new HttpError(404, "Not found");
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(req, env, ctx);
      } catch (e) {
        if (e instanceof HttpError) return json({ error: e.message }, { status: e.status });
        console.error(e);
        return json({ error: "Something went wrong. Please try again." }, { status: 500 });
      }
    }
    // Everything else is the PWA (static assets, with SPA fallback configured in wrangler.jsonc).
    if (env.ASSETS) return env.ASSETS.fetch(req);
    return new Response("Not found", { status: 404 });
  },

  async scheduled(_event: unknown, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        await runTrackCheck(env).catch((e) => console.error("track check failed", e));
        // Housekeeping: old rate-limit windows and used/expired codes.
        const t = Date.now();
        await env.DB.batch([
          env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(t - 86_400_000),
          env.DB.prepare("DELETE FROM email_codes WHERE expires_at < ?").bind(t),
        ]).catch(() => {});
      })(),
    );
  },
};
