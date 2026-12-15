// Turns venues-export.json (from export-caffeine-venues.mjs, or any JSON list of
// old-app venues) into venues-import.sql for the new D1 database.
//
// Usage:
//   npm run venues:sql                 # reads venues-export.json
//   node scripts/venues-to-sql.mjs other.json
// Then load it:
//   npx wrangler d1 execute mawalking-radio --remote --file venues-import.sql
//
// Accepts both the old canister shape (nested `address`) and a flat export
// (address_city, address_latitude, ...) such as Caffeine's data tool produces.
// Re-running is safe: venues with the same id are updated, not duplicated.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AMENITIES = ["Live Music", "Dance Floor", "Full Bar", "Kitchen", "Parking", "Outdoor Seating", "Private Events", "Wheelchair Accessible"];
const TYPES = ["bar", "restaurant", "club", "lounge", "event hall", "other"];

const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : v == null ? "" : String(v).slice(0, max));

function num(...cands) {
  for (const c of cands) {
    const n = typeof c === "string" ? Number(c.trim()) : c;
    if (typeof n === "number" && Number.isFinite(n) && n !== 0) return Math.round(n * 1e5) / 1e5;
  }
  return null; // the old app often stored 0,0 for "unknown"
}

function toMs(v) {
  if (v === undefined || v === null || v === "") return Date.now();
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return Date.now();
  if (n > 1e17) return Math.floor(n / 1e6); // nanoseconds (Internet Computer time)
  if (n > 1e14) return Math.floor(n / 1e3); // microseconds
  if (n < 1e11) return n * 1000; // seconds
  return n;
}

export function convert(old) {
  const a = old.address || {};
  const flat = (k) => old[`address_${k}`];
  const postal = Array.isArray(a.postal_code) ? a.postal_code[0] ?? "" : a.postal_code ?? flat("postal_code") ?? "";

  let amenities = Array.isArray(old.amenities)
    ? old.amenities
    : typeof old.amenities === "string"
      ? old.amenities.split(",")
      : [];
  if (!amenities.length && old.amenities_string) amenities = String(old.amenities_string).split(",");
  amenities = amenities.map((s) => String(s).trim()).map((s) => AMENITIES.find((x) => x.toLowerCase() === s.toLowerCase())).filter(Boolean);
  if (/^yes$/i.test(old.kitchen || "") && !amenities.includes("Kitchen")) amenities.push("Kitchen");
  if (/^yes$/i.test(old.dancing || "") && !amenities.includes("Dance Floor")) amenities.push("Dance Floor");

  const type = String(old.venue_type || "").toLowerCase();
  let website = text(old.website, 300).replace(/\s/g, "");
  if (website && !/^https?:\/\//i.test(website) && /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(website)) website = `https://${website}`;
  const status = old.venue_status === "approved" || old.approved === true ? "approved" : old.venue_status === "rejected" || old.rejected === true ? "rejected" : "pending";
  const extra = [old.drink_discounts && `Drink specials: ${old.drink_discounts}`, old.group_discount && `Group discount: ${old.group_discount}`, old.event_calendar && /^https?:/.test(old.event_calendar) ? `Calendar: ${old.event_calendar}` : old.event_calendar]
    .filter(Boolean)
    .join("\n");

  return {
    id: text(old.id, 64).replace(/[^\w-]/g, "_") || `imp_${Math.random().toString(36).slice(2, 10)}`,
    name: text(old.name, 120) || "Unnamed venue",
    description: text([old.description, old.highlight_quote && `“${old.highlight_quote}”`].filter(Boolean).join("\n\n"), 2000),
    street: text(a.street ?? flat("street"), 200),
    city: text(a.city ?? flat("city"), 100),
    state: text(a.state ?? flat("state"), 100),
    country: text(a.country ?? flat("country"), 60) || "US",
    postal_code: text(postal, 20),
    latitude: num(a.latitude, flat("latitude"), old.latitude),
    longitude: num(a.longitude, flat("longitude"), old.longitude),
    phone: text(old.phone_number || old.contact_info, 40),
    website: /^https?:\/\//i.test(website) ? website : "",
    hours: text(old.hours_of_operation, 500),
    music_genre: text(old.music_genre, 60) || "Rhumba",
    venue_type: TYPES.includes(type) ? type : type ? "other" : "",
    amenities: JSON.stringify(amenities),
    family_friendly: old.is_family_friendly === true || old.is_family_friendly === "true" ? 1 : 0,
    cover_charge: text(old.cover_charge, 100),
    weekly_events: text([old.weekly_events, extra].filter(Boolean).join("\n"), 1000),
    status,
    created_at: toMs(old.date_submitted),
    updated_at: toMs(old.last_modified || old.date_submitted),
  };
}

export function toSql(list) {
  const cols = ["id", "name", "description", "street", "city", "state", "country", "postal_code", "latitude", "longitude", "phone", "website", "hours", "music_genre", "venue_type", "amenities", "family_friendly", "cover_charge", "weekly_events", "status", "created_at", "updated_at"];
  const lines = ["-- Venues imported from the old Caffeine app"];
  for (const old of list) {
    const v = convert(old);
    const updates = cols.filter((c) => c !== "id").map((c) => `${c} = excluded.${c}`).join(", ");
    lines.push(`INSERT INTO venues (${cols.join(", ")}) VALUES (${cols.map((c) => q(v[c])).join(", ")}) ON CONFLICT(id) DO UPDATE SET ${updates};`);
  }
  return lines.join("\n") + "\n";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const file = process.argv[2] || "venues-export.json";
  let data = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(data)) data = data.venues || data.results || data.rows || [];
  const sql = toSql(data);
  writeFileSync("venues-import.sql", sql);
  const missing = data.map(convert).filter((v) => v.latitude === null).map((v) => v.name);
  console.log(`Wrote venues-import.sql with ${data.length} venue(s).`);
  if (missing.length) console.log(`These have no map location yet (fix them in Admin → Edit): ${missing.join(", ")}`);
  console.log("Load it with: npx wrangler d1 execute mawalking-radio --remote --file venues-import.sql");
}
