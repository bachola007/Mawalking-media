import { test } from "node:test";
import assert from "node:assert/strict";
import { convert, toSql } from "../scripts/venues-to-sql.mjs";
import { makeD1 } from "./helpers.mjs";

// Shape returned by the old canister's getApprovedVenues (bigints already stringified).
const old = {
  id: "venue_1700000000000_abc",
  name: "Club O'Kin",
  description: "Best rhumba in town",
  address: { street: "1 Main", city: "Dallas", state: "TX", country: "US", postal_code: ["75201"], latitude: 32.776664, longitude: -96.796988 },
  latitude: "0",
  longitude: "0",
  contact_info: "555-1111",
  phone_number: "",
  website: "clubokin.com",
  music_genre: "Rhumba",
  venue_type: "Club",
  venue_status: "approved",
  approved: true,
  rejected: false,
  amenities: ["Dance Floor", "parking", "Jacuzzi"],
  amenities_string: "",
  is_family_friendly: true,
  hours_of_operation: "Fri 9pm-2am",
  weekly_events: "Saturday live band",
  cover_charge: "$5",
  drink_discounts: "2-for-1 before 10",
  kitchen: "Yes",
  dancing: "",
  highlight_quote: "",
  event_calendar: "",
  group_discount: "",
  date_submitted: "1700000000000000000",
  last_modified: "1700000500000000000",
  rating: 0,
  ac_logo: "",
  map_url: "",
  ven_map_url: "",
  coordinator: "",
  submitted_by: "abc-principal",
};

test("converts the old canister venue shape", () => {
  const v = convert(old);
  assert.equal(v.city, "Dallas");
  assert.equal(v.postal_code, "75201");
  assert.equal(v.latitude, 32.77666);
  assert.equal(v.phone, "555-1111");
  assert.equal(v.website, "https://clubokin.com", "bare domain gets https://");
  assert.equal(convert({ ...old, website: "not a site" }).website, "", "junk dropped");
  assert.deepEqual(JSON.parse(v.amenities), ["Dance Floor", "Parking", "Kitchen"]);
  assert.equal(v.venue_type, "club");
  assert.equal(v.status, "approved");
  assert.equal(v.created_at, 1700000000000, "nanoseconds -> ms");
  assert.match(v.weekly_events, /2-for-1/);
});

test("converts a flat export and treats 0,0 as unknown", () => {
  const v = convert({ id: "x1", name: "Flat", address_city: "Paris", address_country: "FR", address_latitude: 0, address_longitude: 0, venue_status: "approved" });
  assert.equal(v.city, "Paris");
  assert.equal(v.country, "FR");
  assert.equal(v.latitude, null);
});

test("generated SQL loads into the real schema and is safe to re-run", () => {
  const db = makeD1();
  const sql = toSql([old, { ...old, id: "v2", name: "Second" }]);
  db.raw.exec(sql);
  db.raw.exec(sql); // again: upsert, no duplicates
  const rows = db.raw.prepare("SELECT id, name, status FROM venues ORDER BY name").all();
  assert.deepEqual(rows.map((r) => r.name), ["Club O'Kin", "Second"]);
  assert.ok(rows.every((r) => r.status === "approved"));
});
