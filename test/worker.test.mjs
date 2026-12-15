import { fileURLToPath } from "node:url";
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { APP, ctx, makeD1, makeEnv, mockFetch, req } from "./helpers.mjs";

const worker = (await import("../build-test/worker.mjs")).default;

const nowPlayingJson = (shId, title = "Mario", artist = "Franco") => ({
  is_online: true,
  listeners: { current: 12 },
  live: { is_live: false, streamer_name: "" },
  now_playing: { sh_id: shId, elapsed: 10, duration: 300, song: { id: "s" + shId, artist, title, album: "", art: "https://x/art.jpg" } },
  playing_next: { song: { artist: "Papa Wemba", title: "Show Me" } },
  song_history: [],
});

let sentEmails;
let lastCode;
function baseHandlers(extra = []) {
  sentEmails = [];
  return [
    ...extra,
    [
      (u) => u === "https://api.resend.com/emails",
      async (_u, init) => {
        const b = JSON.parse(init.body);
        sentEmails.push(b);
        const m = /code is (\d{6})/.exec(b.text || "");
        if (m) lastCode = m[1];
        return new Response('{"id":"e1"}', { status: 200 });
      },
    ],
    [(u) => u.startsWith("https://nominatim.openstreetmap.org/"), async () => Response.json([{ lat: "40.712776", lon: "-74.005974" }])],
    [(u) => u.includes("/api/nowplaying/"), async () => Response.json(nowPlayingJson(100))],
  ];
}

async function call(env, r) {
  const c = ctx();
  const res = await worker.fetch(r, env, c);
  await Promise.all(c.pending);
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body, headers: res.headers };
}

async function signIn(env, email) {
  let r = await call(env, req("/api/auth/email/start", { method: "POST", body: { email } }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call(env, req("/api/auth/email/verify", { method: "POST", body: { email, code: lastCode } }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const cookie = r.headers.get("set-cookie").split(";")[0];
  return { cookie, user: r.body.user };
}

describe("auth", () => {
  let env;
  beforeEach(() => {
    mockFetch(baseHandlers());
    env = makeEnv(makeD1());
  });

  test("config is public and has no secrets", async () => {
    const r = await call(env, req("/api/config"));
    assert.equal(r.status, 200);
    assert.equal(r.body.googleClientId, env.GOOGLE_CLIENT_ID);
    assert.ok(!JSON.stringify(r.body).includes("re_test"));
  });

  test("email code sign-in, session cookie, /api/me, admin by email (case-insensitive)", async () => {
    const { cookie, user } = await signIn(env, "owner@example.com");
    assert.equal(user.isAdmin, true);
    assert.match(cookie, /^mw_session=/);
    const me = await call(env, req("/api/me", { cookie }));
    assert.equal(me.body.user.email, "owner@example.com");
    assert.equal(me.body.user.isAdmin, true);
    // the raw token is never stored
    const row = env.DB.raw.prepare("SELECT token_hash FROM sessions").get();
    assert.notEqual(row.token_hash, cookie.split("=")[1]);
  });

  test("regular users are not admins", async () => {
    const { user } = await signIn(env, "fan@example.com");
    assert.equal(user.isAdmin, false);
  });

  test("wrong code is rejected and attempts are limited", async () => {
    await call(env, req("/api/auth/email/start", { method: "POST", body: { email: "a@example.com" } }));
    const wrong = lastCode === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      const r = await call(env, req("/api/auth/email/verify", { method: "POST", body: { email: "a@example.com", code: wrong } }));
      assert.equal(r.status, 400);
    }
    const r = await call(env, req("/api/auth/email/verify", { method: "POST", body: { email: "a@example.com", code: lastCode } }));
    assert.equal(r.status, 429, "even the right code is refused after 5 wrong tries");
  });

  test("email start is rate limited per address", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await call(env, req("/api/auth/email/start", { method: "POST", body: { email: "b@example.com" } }));
      assert.equal(r.status, 200);
    }
    const r = await call(env, req("/api/auth/email/start", { method: "POST", body: { email: "b@example.com" } }));
    assert.equal(r.status, 429);
  });

  test("cross-site POSTs are blocked", async () => {
    const r = await call(env, req("/api/auth/email/start", { method: "POST", body: { email: "c@example.com" }, origin: "https://evil.example" }));
    assert.equal(r.status, 403);
  });

  test("logout ends the session", async () => {
    const { cookie } = await signIn(env, "d@example.com");
    await call(env, req("/api/auth/logout", { method: "POST", body: {}, cookie }));
    const me = await call(env, req("/api/me", { cookie }));
    assert.equal(me.body.user, null);
  });
});

describe("google sign-in token verification", () => {
  test("accepts a valid token and rejects a wrong audience or bad signature", async () => {
    const { subtle } = webcrypto;
    const kp = await subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    );
    const pub = await subtle.exportKey("jwk", kp.publicKey);
    const keys = [{ kid: "k1", kty: "RSA", n: pub.n, e: pub.e }];
    const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const make = async (claims) => {
      const unsigned = `${enc({ alg: "RS256", kid: "k1" })}.${enc(claims)}`;
      const sig = await subtle.sign("RSASSA-PKCS1-v1_5", kp.privateKey, new TextEncoder().encode(unsigned));
      return `${unsigned}.${Buffer.from(sig).toString("base64url")}`;
    };
    const claims = {
      iss: "https://accounts.google.com",
      aud: "cid",
      sub: "123",
      email: "Fan@Gmail.com",
      email_verified: true,
      name: "Fan",
      exp: Math.floor(Date.now() / 1000) + 600,
    };
    // Import the internal verifier straight from source via the test bundle.
    const { build } = await import("esbuild");
    const out = await build({ entryPoints: [fileURLToPath(new URL("../worker/auth.ts", import.meta.url))], bundle: true, format: "esm", write: false, platform: "neutral" });
    const mod = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
    const ok = await mod.verifyGoogleIdToken(await make(claims), "cid", keys);
    assert.equal(ok.email, "fan@gmail.com");
    await assert.rejects(mod.verifyGoogleIdToken(await make({ ...claims, aud: "other" }), "cid", keys), /different app/);
    await assert.rejects(mod.verifyGoogleIdToken(await make({ ...claims, email_verified: false }), "cid", keys), /verified/);
    const tampered = (await make(claims)).replace(/\.[^.]+\./, "." + enc({ ...claims, email: "owner@example.com" }) + ".");
    await assert.rejects(mod.verifyGoogleIdToken(tampered, "cid", keys), /could not be verified/);
  });
});

describe("venues", () => {
  let env;
  beforeEach(() => {
    mockFetch(baseHandlers());
    env = makeEnv(makeD1());
  });

  const venue = { name: "Club Kin", city: "New York", state: "NY", street: "1 Main St", amenities: ["Dance Floor", "Bogus"], website: "https://clubkin.example", familyFriendly: true };

  test("must be signed in to submit", async () => {
    const r = await call(env, req("/api/venues", { method: "POST", body: venue }));
    assert.equal(r.status, 401);
  });

  test("submission gets a server id, is geocoded, stays pending, and alerts the owner", async () => {
    const { cookie } = await signIn(env, "fan@example.com");
    const r = await call(env, req("/api/venues", { method: "POST", body: { ...venue, id: "attacker-chosen" }, cookie }));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.notEqual(r.body.id, "attacker-chosen");
    const row = env.DB.raw.prepare("SELECT * FROM venues").get();
    assert.equal(row.status, "pending");
    assert.equal(row.latitude, 40.71278);
    assert.deepEqual(JSON.parse(row.amenities), ["Dance Floor"], "unknown amenities dropped");
    assert.ok(sentEmails.some((e) => e.subject.includes("New venue submitted: Club Kin")));
    const pub = await call(env, req("/api/venues"));
    assert.equal(pub.body.length, 0, "pending venues are not public");
  });

  test("validation errors are clear", async () => {
    const { cookie } = await signIn(env, "fan@example.com");
    let r = await call(env, req("/api/venues", { method: "POST", body: { ...venue, website: "javascript:alert(1)" }, cookie }));
    assert.equal(r.status, 400);
    assert.match(r.body.error, /http/);
    r = await call(env, req("/api/venues", { method: "POST", body: { ...venue, name: "" }, cookie }));
    assert.match(r.body.error, /Venue name is required/);
  });

  test("5 submissions per 30 days", async () => {
    const { cookie } = await signIn(env, "fan@example.com");
    for (let i = 0; i < 5; i++) assert.equal((await call(env, req("/api/venues", { method: "POST", body: venue, cookie }))).status, 201);
    const r = await call(env, req("/api/venues", { method: "POST", body: venue, cookie }));
    assert.equal(r.status, 429);
    const mine = await call(env, req("/api/my/venues", { cookie }));
    assert.equal(mine.body.recentCount, 5);
  });

  test("admin approves; venue becomes public and shows up nearby", async () => {
    const fan = await signIn(env, "fan@example.com");
    const { body } = await call(env, req("/api/venues", { method: "POST", body: venue, cookie: fan.cookie }));
    const notAdmin = await call(env, req(`/api/admin/venues/${body.id}/approve`, { method: "POST", body: {}, cookie: fan.cookie }));
    assert.equal(notAdmin.status, 403);

    const owner = await signIn(env, "owner@example.com");
    const pending = await call(env, req("/api/admin/venues?status=pending", { cookie: owner.cookie }));
    assert.equal(pending.body.length, 1);
    assert.equal(pending.body[0].submittedBy, "fan@example.com");
    assert.equal((await call(env, req(`/api/admin/venues/${body.id}/approve`, { method: "POST", body: {}, cookie: owner.cookie }))).status, 200);

    const near = await call(env, req("/api/venues?lat=40.73&lng=-73.99&radius=25"));
    assert.equal(near.body.length, 1);
    assert.ok(near.body[0].distanceMiles < 2);
    const far = await call(env, req("/api/venues?lat=34.05&lng=-118.24&radius=25"));
    assert.equal(far.body.length, 0);
    const one = await call(env, req(`/api/venues/${body.id}`));
    assert.equal(one.body.name, "Club Kin");
    assert.equal(one.body.submittedBy, undefined, "submitter email is not public");

    const edit = await call(env, req(`/api/admin/venues/${body.id}`, { method: "PUT", body: { ...venue, name: "Club Kinshasa", latitude: 40.7, longitude: -74 }, cookie: owner.cookie }));
    assert.equal(edit.status, 200);
    assert.equal((await call(env, req(`/api/venues/${body.id}`))).body.name, "Club Kinshasa");

    const audit = await call(env, req("/api/admin/audit", { cookie: owner.cookie }));
    assert.deepEqual(audit.body.slice(0, 2).map((a) => a.action), ["edit-venue", "approve-venue"]);

    assert.equal((await call(env, req(`/api/admin/venues/${body.id}`, { method: "DELETE", cookie: owner.cookie }))).status, 200);
    assert.equal((await call(env, req(`/api/venues/${body.id}`))).status, 404);
  });

  test("song requests need sign-in and show up for the admin", async () => {
    assert.equal((await call(env, req("/api/requests", { method: "POST", body: { kind: "song", text: "Mario" } }))).status, 401);
    const fan = await signIn(env, "fan@example.com");
    assert.equal((await call(env, req("/api/requests", { method: "POST", body: { kind: "song", text: "Mario – Franco" }, cookie: fan.cookie }))).status, 201);
    const owner = await signIn(env, "owner@example.com");
    const list = await call(env, req("/api/admin/requests", { cookie: owner.cookie }));
    assert.equal(list.body[0].text, "Mario – Franco");
    assert.equal(list.body[0].email, "fan@example.com");
  });
});

describe("now playing + schedule", () => {
  test("now playing is trimmed to what the app needs", async () => {
    mockFetch(baseHandlers());
    const env = makeEnv(makeD1());
    const r = await call(env, req("/api/now-playing"));
    assert.equal(r.body.track.title, "Mario");
    assert.equal(r.body.next.artist, "Papa Wemba");
    assert.equal(r.body.listeners, 12);
  });
  test("live streamer details are passed through", async () => {
    mockFetch([[(u) => u.includes("/api/nowplaying/"), async () => Response.json({
      ...nowPlayingJson(7),
      live: { is_live: true, streamer_name: "DJ Mbuta", broadcast_start: 1700000000, art: "https://www.mawalkingradio.app/api/station/1/streamer/2/art" },
    })]]);
    const env = makeEnv(makeD1(), { STATION_BASE: "https://live-test.example" }); // own URL: skip the 10 s now-playing cache
    const r = await call(env, req("/api/now-playing"));
    assert.deepEqual(r.body.live, { isLive: true, streamer: "DJ Mbuta", art: "https://www.mawalkingradio.app/api/station/1/streamer/2/art", since: 1700000000000 });
  });
  test("not live: empty streamer fields", async () => {
    mockFetch([[(u) => u.includes("/api/nowplaying/"), async () => Response.json({ ...nowPlayingJson(8), live: { is_live: false, streamer_name: "", broadcast_start: null, art: null } })]]);
    const env = makeEnv(makeD1(), { STATION_BASE: "https://not-live-test.example" });
    const r = await call(env, req("/api/now-playing"));
    assert.deepEqual(r.body.live, { isLive: false, streamer: "", art: "", since: 0 });
  });
  test("schedule maps AzuraCast fields", async () => {
    mockFetch([[(u) => u.includes("/schedule"), async () => Response.json([{ id: 1, name: "Rhumba Night", start_timestamp: 1700000000, end_timestamp: 1700003600, is_now: true }])]]);
    const env = makeEnv(makeD1());
    const r = await call(env, req("/api/schedule"));
    assert.deepEqual(r.body[0], { id: "1", name: "Rhumba Night", description: "", start: 1700000000000, end: 1700003600000, isNow: true, type: "" });
  });
});

describe("push alerts", () => {
  let env, pushes, playId, gone;
  beforeEach(async () => {
    const { subtle } = webcrypto;
    const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pubRaw = Buffer.from(await subtle.exportKey("raw", kp.publicKey)).toString("base64url");
    pushes = [];
    playId = 100;
    gone = new Set();
    mockFetch(
      baseHandlers([
        [(u) => u.includes("/api/nowplaying/"), async () => Response.json(nowPlayingJson(playId))],
        [
          (u) => u.startsWith("https://fcm.googleapis.com/"),
          async (u, init) => {
            const auth = init.headers.authorization;
            // verify the VAPID JWT signature with the public key
            const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(auth);
            assert.equal(k, pubRaw);
            const [h, p, s] = jwt.split(".");
            const key = await subtle.importKey("raw", Buffer.from(k, "base64url"), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
            const valid = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(s, "base64url"), new TextEncoder().encode(`${h}.${p}`));
            assert.ok(valid, "VAPID signature verifies");
            const claims = JSON.parse(Buffer.from(p, "base64url").toString());
            assert.equal(claims.aud, "https://fcm.googleapis.com");
            assert.equal(claims.sub, "mailto:info@mawalkingradio.com");
            assert.ok(["now-playing", "test"].includes(init.headers.topic));
            pushes.push(u);
            return new Response(null, { status: gone.has(u) ? 410 : 201 });
          },
        ],
      ]),
    );
    env = makeEnv(makeD1(), {
      VAPID_PUBLIC_KEY: pubRaw,
      VAPID_PRIVATE_JWK: JSON.stringify(await subtle.exportKey("jwk", kp.privateKey)),
    });
  });

  const sub = (n) => `https://fcm.googleapis.com/fcm/send/device${n}`;
  const cron = async () => {
    const c = ctx();
    await worker.scheduled({}, env, c);
    await Promise.all(c.pending);
  };

  test("rejects endpoints that aren't real push services", async () => {
    const r = await call(env, req("/api/push/subscribe", { method: "POST", body: { endpoint: "https://evil.example/collect" } }));
    assert.equal(r.status, 400);
  });

  test("sends in batches, rotates fairly, resets per track, drops expired subscriptions", async () => {
    for (let i = 1; i <= 5; i++) assert.equal((await call(env, req("/api/push/subscribe", { method: "POST", body: { endpoint: sub(i) } }))).status, 200);
    gone.add(sub(2));

    await cron(); // track 100 starts: batch of 2
    assert.deepEqual([...pushes].sort(), [sub(1), sub(2)]);
    await cron(); // next 2
    await cron(); // last 1
    await cron(); // nothing left for this track
    assert.deepEqual([...pushes].sort(), [sub(1), sub(2), sub(3), sub(4), sub(5)]);
    assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM push_subscriptions").get().n, 4, "410 Gone removed");

    pushes.length = 0;
    playId = 101; // new track: rotation continues where it left off
    await cron();
    assert.deepEqual([...pushes].sort(), [sub(1), sub(3)]);
  });

  test("admin can switch alerts off", async () => {
    await call(env, req("/api/push/subscribe", { method: "POST", body: { endpoint: sub(1) } }));
    const owner = await signIn(env, "owner@example.com");
    await call(env, req("/api/admin/push", { method: "POST", body: { enabled: false }, cookie: owner.cookie }));
    await cron();
    assert.equal(pushes.length, 0);
    const st = await call(env, req("/api/admin/push", { cookie: owner.cookie }));
    assert.equal(st.body.enabled, false);
    assert.equal(st.body.subscribers, 1);
  });

  test("admin test push goes to their own device", async () => {
    const owner = await signIn(env, "owner@example.com");
    await call(env, req("/api/push/subscribe", { method: "POST", body: { endpoint: sub(9) }, cookie: owner.cookie }));
    const r = await call(env, req("/api/admin/push/test", { method: "POST", body: {}, cookie: owner.cookie }));
    assert.equal(r.body.sent, 1);
    assert.deepEqual(r.body.results, [{ result: "ok", status: 201, reason: "", host: "fcm.googleapis.com" }]);
  });

  test("a rejected alert reports the push service's reason (e.g. Apple's BadJwtToken)", async () => {
    const calls = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.startsWith("https://web.push.apple.com/")) {
        assert.equal(init.headers["content-length"], undefined, "no hand-set content-length");
        assert.equal(init.body.byteLength, 0, "empty body");
        return new Response('{"reason":"BadJwtToken"}', { status: 403 });
      }
      return calls(input, init);
    };
    const owner = await signIn(env, "owner@example.com");
    await call(env, req("/api/push/subscribe", { method: "POST", body: { endpoint: "https://web.push.apple.com/QAbc123" }, cookie: owner.cookie }));
    const r = await call(env, req("/api/admin/push/test", { method: "POST", body: {}, cookie: owner.cookie }));
    assert.equal(r.body.sent, 0);
    assert.deepEqual(r.body.results, [{ result: "error", status: 403, reason: "BadJwtToken", host: "web.push.apple.com" }]);
    const st = await call(env, req("/api/admin/push", { cookie: owner.cookie }));
    assert.equal(st.body.keysSet, true);
  });
});
