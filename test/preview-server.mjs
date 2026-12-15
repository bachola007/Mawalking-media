// Local preview without Cloudflare: serves dist/ and runs the real Worker for /api/*
// against SQLite, with the station, geocoder and email faked. Used for browser tests.
// Usage: npm run build && npm test && node test/preview-server.mjs [port]
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { makeD1, makeEnv } from "./helpers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const port = Number(process.argv[2] || 8787);
const worker = (await import("../build-test/worker.mjs")).default;
const db = makeD1();
const env = makeEnv(db, {
  APP_URL: `http://localhost:${port}`,
  GOOGLE_CLIENT_ID: "",
  ADMIN_EMAILS: "owner@example.com",
  PUSH_BATCH_SIZE: "35",
  STREAM_URL: `http://localhost:${port}/__stream`, // fake stream for player tests (see below)
});

// Fake radio stream. Modes (set with /__stream-mode?m=...):
//   short  = 3 s of tone, then the stream ends (like a dropped connection)
//   stall  = 1 s of tone, then the connection hangs without closing (a frozen stream)
//   fail   = refuse the connection
export const stream = { mode: "short", requests: 0 };
function wav(seconds, declaredSeconds = seconds) {
  const rate = 8000, n = Math.floor(rate * seconds), dataLen = Math.floor(rate * declaredSeconds) * 2;
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + dataLen, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 3000), 44 + i * 2);
  return b;
}
export const codes = {};

// Sample data
const t = Date.now();
const venues = [
  ["v_demo1", "Club Kinshasa", "Brooklyn", "NY", 40.6782, -73.9442, "Live band every Saturday. Rhumba until close.", '["Live Music","Dance Floor","Full Bar"]'],
  ["v_demo2", "Soukous Lounge", "Newark", "NJ", 40.7357, -74.1724, "Friday Soukous night with DJ Mbuta.", '["Dance Floor","Kitchen"]'],
  ["v_demo3", "Ndombolo Bar & Grill", "Houston", "TX", 29.7604, -95.3698, "Congolese kitchen and Sunday Rhumba afternoons.", '["Kitchen","Parking","Outdoor Seating"]'],
];
for (const [id, name, city, state, lat, lng, ev, am] of venues)
  db.raw.prepare("INSERT INTO venues (id,name,description,street,city,state,latitude,longitude,phone,website,hours,venue_type,amenities,family_friendly,cover_charge,weekly_events,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'approved',?,?)")
    .run(id, name, `A favorite spot for Rhumba lovers in ${city}.`, "123 Main St", city, state, lat, lng, "(555) 010-2030", "https://example.com", "Fri–Sat 9pm–3am", "club", am, 1, "$10 after 10pm", ev, t, t);
db.raw.prepare("INSERT INTO users (email,name,created_at,last_login) VALUES ('fan@example.com','',?,?)").run(t, t);
db.raw.prepare("INSERT INTO venues (id,name,city,state,street,status,submitted_by,created_at,updated_at,weekly_events) VALUES ('v_pend1','Rumba Republic','Atlanta','GA','55 Peach St','pending',1,?,?,'Thursday Rhumba lessons')").run(t, t);
db.raw.prepare("INSERT INTO song_requests (user_id,kind,text,created_at) VALUES (1,'song','Mario – Franco & TPOK Jazz',?)").run(t);

const art = `http://localhost:${port}/icons/logo-256.png`;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url;
  if (url.includes("/api/nowplaying/"))
    return Response.json({
      is_online: true,
      listeners: { current: 27 },
      live: process.env.PREVIEW_LIVE
        ? { is_live: true, streamer_name: "DJ Mbuta", broadcast_start: Math.floor(t / 1000) - 1500, art: `http://localhost:${port}/icons/icon-192.png` }
        : { is_live: false },
      now_playing: { sh_id: 1, elapsed: 60, duration: 320, song: { id: "a", artist: "Franco & TPOK Jazz", title: "Mario", art } },
      playing_next: { song: { artist: "Papa Wemba", title: "Show Me the Way", art } },
      song_history: [
        { played_at: t / 1000 - 300, song: { artist: "Koffi Olomide", title: "Effrakata", art } },
        { played_at: t / 1000 - 640, song: { artist: "Tabu Ley Rochereau", title: "Muzina", art } },
        { played_at: t / 1000 - 990, song: { artist: "M'bilia Bel", title: "Nakei Nairobi", art } },
      ],
    });
  if (url.includes("/schedule")) {
    const h = 3600;
    const n = Math.floor(t / 1000);
    const start = n - (n % h);
    return Response.json([
      { id: 1, name: "Rhumba Classics", description: "Golden-era Congolese Rhumba", start_timestamp: start - h, end_timestamp: start + h, is_now: true },
      { id: 2, name: "Soukous Fever", description: "High-energy sebene", start_timestamp: start + h, end_timestamp: start + 3 * h },
      { id: 3, name: "Late Night Love Songs", description: "", start_timestamp: start + 3 * h, end_timestamp: start + 5 * h },
      { id: 4, name: "Sunday Gospel Rhumba", description: "", start_timestamp: start + 26 * h, end_timestamp: start + 28 * h },
    ]);
  }
  if (url.startsWith("https://nominatim.")) return Response.json([{ lat: "33.749", lon: "-84.388" }]);
  if (url === "https://api.resend.com/emails") {
    const b = JSON.parse(init.body);
    const m = /code is (\d{6})/.exec(b.text || "");
    if (m) codes[b.to[0]] = m[1];
    console.log("[email]", b.to.join(","), "|", b.subject);
    return Response.json({ id: "x" });
  }
  throw new Error("blocked fetch " + url);
};

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".map": "application/json" };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (url.pathname === "/__stream-mode") {
    stream.mode = url.searchParams.get("m") || stream.mode;
    return res.end(JSON.stringify(stream));
  }
  if (url.pathname === "/__stream") {
    stream.requests++;
    if (stream.mode === "fail") {
      res.statusCode = 503;
      return res.end();
    }
    res.setHeader("content-type", "audio/wav");
    res.setHeader("cache-control", "no-store");
    if (stream.mode === "stall") {
      res.write(wav(1, 3600)); // claims an hour of audio, sends 1 s, then goes silent
      return; // never end
    }
    return res.end(wav(3));
  }
  if (url.pathname === "/__codes") {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify(codes));
  }
  if (url.pathname.startsWith("/api/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(",") : v);
    const r = new Request(url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const pending = [];
    const out = await worker.fetch(r, env, { waitUntil: (p) => pending.push(p) });
    res.statusCode = out.status;
    out.headers.forEach((v, k) => res.setHeader(k, k === "set-cookie" ? v.replace("; Secure", "") : v));
    res.end(Buffer.from(await out.arrayBuffer()));
    return;
  }
  let file = join(root, "dist", url.pathname);
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, "dist", "index.html"); // SPA fallback
  res.setHeader("content-type", types[extname(file)] || "application/octet-stream");
  res.end(readFileSync(file));
}).listen(port, () => console.log(`Preview on http://localhost:${port}`));
