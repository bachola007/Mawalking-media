export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const init: RequestInit = { method: opts.method || "GET", credentials: "same-origin", headers: {} };
  if (opts.body !== undefined) {
    (init.headers as Record<string, string>)["content-type"] = "application/json";
    init.body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, "You seem to be offline. Please check your connection.");
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`);
  return data as T;
}

// ---------- shared types ----------

export interface User {
  id: number;
  email: string;
  name: string;
  isAdmin: boolean;
}

export interface Config {
  googleClientId: string;
  vapidPublicKey: string;
  streamUrl: string;
  hlsUrl?: string;
  amenities: string[];
  venueTypes: string[];
}

export interface Track {
  id: string;
  playId: string;
  artist: string;
  title: string;
  album: string;
  art: string;
  elapsed: number;
  duration: number;
}

export interface NowPlaying {
  isOnline: boolean;
  listeners: number;
  live: { isLive: boolean; streamer: string; art: string; since: number };
  track: Track | null;
  next: { artist: string; title: string; art: string } | null;
  history: { artist: string; title: string; art: string; playedAt: number }[];
  updatedAt: number;
}

export interface Show {
  id: string;
  name: string;
  description: string;
  start: number;
  end: number;
  isNow: boolean;
}

export interface Venue {
  id: string;
  name: string;
  description: string;
  street: string;
  city: string;
  state: string;
  country: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
  phone: string;
  website: string;
  hours: string;
  musicGenre: string;
  venueType: string;
  amenities: string[];
  familyFriendly: boolean;
  coverCharge: string;
  weeklyEvents: string;
  status: "pending" | "approved" | "rejected";
  createdAt: number;
  updatedAt: number;
  distanceMiles?: number | null;
  submittedBy?: string | null;
}
