import type { Env } from "./env";
import { HttpError, json } from "./util";

/** Trimmed now-playing data from AzuraCast; the frontend and service worker only need this. */
export interface NowPlaying {
  isOnline: boolean;
  listeners: number;
  /** When a DJ is broadcasting live through AzuraCast. art = streamer avatar (may be empty); since = ms timestamp or 0. */
  live: { isLive: boolean; streamer: string; art: string; since: number };
  track: { id: string; playId: string; artist: string; title: string; album: string; art: string; elapsed: number; duration: number } | null;
  next: { artist: string; title: string; art: string } | null;
  history: { artist: string; title: string; art: string; playedAt: number }[];
  updatedAt: number;
}

// In-memory cache per Worker instance, plus Cloudflare's edge cache when available.
const memo = new Map<string, { at: number; body: string }>();

async function cachedFetch(url: string, ttlSeconds: number): Promise<string> {
  const hit = memo.get(url);
  if (hit && Date.now() - hit.at < ttlSeconds * 1000) return hit.body;

  const edge = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(url);
  if (edge) {
    const r = await edge.match(key);
    if (r) {
      const body = await r.text();
      memo.set(url, { at: Date.now(), body });
      return body;
    }
  }
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "MawalkingRadioApp/1.0" } });
  if (!res.ok) {
    if (hit) return hit.body; // serve stale rather than fail
    throw new HttpError(502, "The station is not responding right now.");
  }
  const body = await res.text();
  memo.set(url, { at: Date.now(), body });
  if (edge) {
    await edge.put(key, new Response(body, { headers: { "cache-control": `public, max-age=${ttlSeconds}` } }));
  }
  return body;
}

type Song = { id?: string; text?: string; artist?: string; title?: string; album?: string; art?: string };

export function trimNowPlaying(raw: Record<string, any>): NowPlaying {
  const np = raw.now_playing || {};
  const song: Song = np.song || {};
  const next: Song | undefined = raw.playing_next?.song;
  return {
    isOnline: raw.is_online !== false,
    listeners: Number(raw.listeners?.current ?? raw.listeners?.total ?? 0),
    live: {
      isLive: !!raw.live?.is_live,
      streamer: String(raw.live?.streamer_name || ""),
      art: String(raw.live?.art || ""),
      since: raw.live?.broadcast_start ? Number(raw.live.broadcast_start) * 1000 : 0,
    },
    track: np.song
      ? {
          id: String(song.id || song.text || ""),
          playId: String(np.sh_id ?? np.played_at ?? song.id ?? ""),
          artist: String(song.artist || ""),
          title: String(song.title || song.text || ""),
          album: String(song.album || ""),
          art: String(song.art || ""),
          elapsed: Number(np.elapsed || 0),
          duration: Number(np.duration || 0),
        }
      : null,
    next: next ? { artist: String(next.artist || ""), title: String(next.title || next.text || ""), art: String(next.art || "") } : null,
    history: Array.isArray(raw.song_history)
      ? raw.song_history.slice(0, 10).map((h: any) => ({
          artist: String(h.song?.artist || ""),
          title: String(h.song?.title || h.song?.text || ""),
          art: String(h.song?.art || ""),
          playedAt: Number(h.played_at || 0),
        }))
      : [],
    updatedAt: Date.now(),
  };
}

export async function fetchNowPlaying(env: Env, ttlSeconds = 10): Promise<NowPlaying> {
  const url = `${env.STATION_BASE}/api/nowplaying/${env.STATION_SHORTCODE}`;
  const body = await cachedFetch(url, ttlSeconds);
  return trimNowPlaying(JSON.parse(body));
}

export async function nowPlayingResponse(env: Env): Promise<Response> {
  return json(await fetchNowPlaying(env), { headers: { "cache-control": "public, max-age=10" } });
}

export async function scheduleResponse(env: Env): Promise<Response> {
  const url = `${env.STATION_BASE}/api/station/${env.STATION_SHORTCODE}/schedule?rows=50`;
  const raw = JSON.parse(await cachedFetch(url, 300));
  const items = Array.isArray(raw)
    ? raw.map((s: any) => ({
        id: String(s.id ?? `${s.name}-${s.start_timestamp}`),
        name: String(s.name || s.title || "Show"),
        description: String(s.description || ""),
        start: Number(s.start_timestamp || 0) * 1000,
        end: Number(s.end_timestamp || 0) * 1000,
        isNow: !!s.is_now,
        type: String(s.type || ""),
      }))
    : [];
  return json(items, { headers: { "cache-control": "public, max-age=300" } });
}
