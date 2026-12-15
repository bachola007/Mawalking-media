import type { Env, ExecutionContext } from "./env";
import type { User } from "./auth";
import { escapeHtml, sendEmail } from "./email";
import { HttpError, audit, json, now, randomToken, rateLimit, readJson, str } from "./util";

export const AMENITIES = [
  "Live Music",
  "Dance Floor",
  "Full Bar",
  "Kitchen",
  "Parking",
  "Outdoor Seating",
  "Private Events",
  "Wheelchair Accessible",
];
export const VENUE_TYPES = ["bar", "restaurant", "club", "lounge", "event hall", "other"];
const SUBMISSIONS_PER_30_DAYS = 5;

interface VenueRow {
  id: string;
  name: string;
  description: string;
  street: string;
  city: string;
  state: string;
  country: string;
  postal_code: string;
  latitude: number | null;
  longitude: number | null;
  phone: string;
  website: string;
  hours: string;
  music_genre: string;
  venue_type: string;
  amenities: string;
  family_friendly: number;
  cover_charge: string;
  weekly_events: string;
  status: string;
  submitted_by: number | null;
  created_at: number;
  updated_at: number;
  submitter_email?: string | null;
}

export function toVenue(r: VenueRow, includePrivate = false) {
  let amenities: string[] = [];
  try {
    amenities = JSON.parse(r.amenities);
  } catch {}
  const v = {
    id: r.id,
    name: r.name,
    description: r.description,
    street: r.street,
    city: r.city,
    state: r.state,
    country: r.country,
    postalCode: r.postal_code,
    latitude: r.latitude,
    longitude: r.longitude,
    phone: r.phone,
    website: r.website,
    hours: r.hours,
    musicGenre: r.music_genre,
    venueType: r.venue_type,
    amenities,
    familyFriendly: !!r.family_friendly,
    coverCharge: r.cover_charge,
    weeklyEvents: r.weekly_events,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
  return includePrivate ? { ...v, submittedBy: r.submitter_email ?? null } : v;
}

/** Validates venue fields from a submission or admin edit. */
export function parseVenueInput(b: Record<string, unknown>) {
  const website = str(b.website, 300, "Website");
  if (website && !/^https?:\/\/[^\s]+$/i.test(website)) throw new HttpError(400, "Website must start with http:// or https://");
  const amenities = Array.isArray(b.amenities)
    ? b.amenities.filter((a): a is string => typeof a === "string" && AMENITIES.includes(a))
    : [];
  const venueType = str(b.venueType, 40, "Venue type").toLowerCase();
  const lat = b.latitude === null || b.latitude === undefined || b.latitude === "" ? null : Number(b.latitude);
  const lng = b.longitude === null || b.longitude === undefined || b.longitude === "" ? null : Number(b.longitude);
  if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) throw new HttpError(400, "Latitude must be between -90 and 90");
  if (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) throw new HttpError(400, "Longitude must be between -180 and 180");
  return {
    name: str(b.name, 120, "Venue name", true),
    description: str(b.description, 2000, "Description"),
    street: str(b.street, 200, "Street"),
    city: str(b.city, 100, "City", true),
    state: str(b.state, 100, "State"),
    country: str(b.country, 60, "Country") || "US",
    postal_code: str(b.postalCode, 20, "Postal code"),
    phone: str(b.phone, 40, "Phone"),
    website,
    hours: str(b.hours, 500, "Hours"),
    music_genre: str(b.musicGenre, 60, "Music genre") || "Rhumba",
    venue_type: VENUE_TYPES.includes(venueType) ? venueType : "other",
    amenities: JSON.stringify(amenities),
    family_friendly: b.familyFriendly ? 1 : 0,
    cover_charge: str(b.coverCharge, 100, "Cover charge"),
    weekly_events: str(b.weeklyEvents, 1000, "Weekly events"),
    latitude: lat === null ? null : Math.round(lat * 1e5) / 1e5,
    longitude: lng === null ? null : Math.round(lng * 1e5) / 1e5,
  };
}

function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3958.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Best-effort address -> coordinates via OpenStreetMap Nominatim. Admins can correct it. */
export async function geocode(env: Env, v: { street: string; city: string; state: string; postal_code: string; country: string }) {
  const q = [v.street, v.city, v.state, v.postal_code, v.country].filter(Boolean).join(", ");
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`, {
      headers: { "user-agent": `MawalkingRadioApp/1.0 (${env.ALERT_EMAIL || "info@mawalkingradio.com"})` },
    });
    if (!res.ok) return null;
    const arr = (await res.json()) as { lat: string; lon: string }[];
    if (!arr.length) return null;
    return { latitude: Math.round(Number(arr[0].lat) * 1e5) / 1e5, longitude: Math.round(Number(arr[0].lon) * 1e5) / 1e5 };
  } catch {
    return null;
  }
}

// ---------------- public ----------------

export async function listApproved(req: Request, env: Env): Promise<Response> {
  const u = new URL(req.url);
  const lat = Number(u.searchParams.get("lat"));
  const lng = Number(u.searchParams.get("lng"));
  const radius = Math.min(Math.max(Number(u.searchParams.get("radius")) || 25, 1), 500);
  const { results } = await env.DB.prepare("SELECT * FROM venues WHERE status = 'approved' ORDER BY name").all<VenueRow>();
  let venues = results.map((r) => ({ ...toVenue(r), distanceMiles: null as number | null }));
  if (u.searchParams.has("lat") && Number.isFinite(lat) && Number.isFinite(lng)) {
    venues = venues
      .filter((v) => v.latitude !== null && v.longitude !== null)
      .map((v) => ({ ...v, distanceMiles: Math.round(haversineMiles(lat, lng, v.latitude!, v.longitude!) * 10) / 10 }))
      .filter((v) => v.distanceMiles! <= radius)
      .sort((a, b) => a.distanceMiles! - b.distanceMiles!);
  }
  return json(venues); // no browser caching: approvals and edits show up immediately
}

export async function getApproved(env: Env, id: string): Promise<Response> {
  const r = await env.DB.prepare("SELECT * FROM venues WHERE id = ? AND status = 'approved'").bind(id).first<VenueRow>();
  if (!r) throw new HttpError(404, "Venue not found");
  return json(toVenue(r));
}

// ---------------- signed-in users ----------------

export async function submitVenue(req: Request, env: Env, ctx: ExecutionContext, user: User): Promise<Response> {
  const since = now() - 30 * 86_400_000;
  const { n } = (await env.DB.prepare("SELECT COUNT(*) AS n FROM venues WHERE submitted_by = ? AND created_at > ?")
    .bind(user.id, since)
    .first<{ n: number }>())!;
  if (n >= SUBMISSIONS_PER_30_DAYS && !user.isAdmin)
    throw new HttpError(429, `You can submit up to ${SUBMISSIONS_PER_30_DAYS} venues every 30 days.`);

  const v = parseVenueInput(await readJson(req));
  if (v.latitude === null || v.longitude === null) {
    const g = await geocode(env, v);
    if (g) Object.assign(v, g);
  }
  // The server always creates the id, so a submission can never overwrite another venue.
  const id = `v_${randomToken(9)}`;
  const t = now();
  await env.DB.prepare(
    `INSERT INTO venues (id, name, description, street, city, state, country, postal_code, latitude, longitude,
      phone, website, hours, music_genre, venue_type, amenities, family_friendly, cover_charge, weekly_events,
      status, submitted_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
  )
    .bind(
      id, v.name, v.description, v.street, v.city, v.state, v.country, v.postal_code, v.latitude, v.longitude,
      v.phone, v.website, v.hours, v.music_genre, v.venue_type, v.amenities, v.family_friendly, v.cover_charge,
      v.weekly_events, user.id, t, t,
    )
    .run();
  await audit(env.DB, user.email, "submit-venue", `${v.name} (${id})`);

  if (env.ALERT_EMAIL) {
    ctx.waitUntil(
      sendEmail(env, {
        to: env.ALERT_EMAIL,
        subject: `New venue submitted: ${v.name}`,
        html:
          `<h2>New venue submitted</h2><p><b>${escapeHtml(v.name)}</b><br>${escapeHtml([v.city, v.state].filter(Boolean).join(", "))}</p>` +
          `<p>Submitted by ${escapeHtml(user.email)}</p>` +
          `<p><a href="${env.APP_URL}/admin">Review it in the admin panel</a></p>`,
      }),
    );
  }
  return json({ id, status: "pending" }, { status: 201 });
}

export async function mySubmissions(env: Env, user: User): Promise<Response> {
  const { results } = await env.DB.prepare("SELECT * FROM venues WHERE submitted_by = ? ORDER BY created_at DESC")
    .bind(user.id)
    .all<VenueRow>();
  const since = now() - 30 * 86_400_000;
  return json({
    venues: results.map((r) => toVenue(r)),
    recentCount: results.filter((r) => r.created_at > since).length,
    limit: SUBMISSIONS_PER_30_DAYS,
  });
}

export async function submitRequest(req: Request, env: Env, user: User): Promise<Response> {
  await rateLimit(env.DB, `request:user:${user.id}`, 5, 3_600_000);
  const b = await readJson(req);
  const kind = ["song", "artist", "show"].includes(String(b.kind)) ? String(b.kind) : "song";
  const text = str(b.text, 500, "Request", true);
  await env.DB.prepare("INSERT INTO song_requests (user_id, kind, text, created_at) VALUES (?, ?, ?, ?)")
    .bind(user.id, kind, text, now())
    .run();
  return json({ ok: true }, { status: 201 });
}

// ---------------- admin ----------------

export async function adminList(req: Request, env: Env): Promise<Response> {
  const status = new URL(req.url).searchParams.get("status") || "pending";
  if (!["pending", "approved", "rejected"].includes(status)) throw new HttpError(400, "Unknown status");
  const { results } = await env.DB.prepare(
    "SELECT v.*, u.email AS submitter_email FROM venues v LEFT JOIN users u ON u.id = v.submitted_by WHERE v.status = ? ORDER BY v.created_at DESC",
  )
    .bind(status)
    .all<VenueRow>();
  return json(results.map((r) => toVenue(r, true)));
}

export async function adminSetStatus(env: Env, admin: User, id: string, status: "approved" | "rejected"): Promise<Response> {
  const r = await env.DB.prepare("UPDATE venues SET status = ?, updated_at = ? WHERE id = ?").bind(status, now(), id).run();
  if (!r.meta.changes) throw new HttpError(404, "Venue not found");
  await audit(env.DB, admin.email, status === "approved" ? "approve-venue" : "reject-venue", id);
  return json({ ok: true });
}

export async function adminUpdate(req: Request, env: Env, admin: User, id: string): Promise<Response> {
  const v = parseVenueInput(await readJson(req));
  const r = await env.DB.prepare(
    `UPDATE venues SET name=?, description=?, street=?, city=?, state=?, country=?, postal_code=?, latitude=?, longitude=?,
      phone=?, website=?, hours=?, music_genre=?, venue_type=?, amenities=?, family_friendly=?, cover_charge=?,
      weekly_events=?, updated_at=? WHERE id = ?`,
  )
    .bind(
      v.name, v.description, v.street, v.city, v.state, v.country, v.postal_code, v.latitude, v.longitude,
      v.phone, v.website, v.hours, v.music_genre, v.venue_type, v.amenities, v.family_friendly, v.cover_charge,
      v.weekly_events, now(), id,
    )
    .run();
  if (!r.meta.changes) throw new HttpError(404, "Venue not found");
  await audit(env.DB, admin.email, "edit-venue", id);
  return json({ ok: true });
}

export async function adminDelete(env: Env, admin: User, id: string): Promise<Response> {
  const r = await env.DB.prepare("DELETE FROM venues WHERE id = ?").bind(id).run();
  if (!r.meta.changes) throw new HttpError(404, "Venue not found");
  await audit(env.DB, admin.email, "delete-venue", id);
  return json({ ok: true });
}
