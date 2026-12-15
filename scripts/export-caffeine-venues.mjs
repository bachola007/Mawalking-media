// Exports the APPROVED venues from the old Caffeine app (Internet Computer canister)
// into venues-export.json. Approved venues are public, so no sign-in is needed.
//
// Usage (from the project folder):
//   npm install --no-save @icp-sdk/core@4.1.1
//   node scripts/export-caffeine-venues.mjs
//
// Pending venues are admin-only in the old app, so they aren't included.
// Then run: npm run venues:sql   (turns venues-export.json into venues-import.sql)
import { writeFileSync } from "node:fs";
import { Actor, HttpAgent } from "@icp-sdk/core/agent";

const CANISTER_ID = process.argv[2] || "ymazt-zaaaa-aaaag-auolq-cai"; // the old app's backend
const HOST = "https://icp-api.io";

const idlFactory = ({ IDL }) => {
  const Address = IDL.Record({
    latitude: IDL.Float64,
    street: IDL.Text,
    country: IDL.Text,
    city: IDL.Text,
    postal_code: IDL.Opt(IDL.Text),
    state: IDL.Text,
    longitude: IDL.Float64,
  });
  const Venue = IDL.Record({
    id: IDL.Text,
    latitude: IDL.Text,
    event_calendar: IDL.Text,
    venue_status: IDL.Text,
    map_url: IDL.Text,
    name: IDL.Text,
    drink_discounts: IDL.Text,
    ac_logo: IDL.Text,
    amenities_string: IDL.Text,
    is_family_friendly: IDL.Bool,
    ven_map_url: IDL.Text,
    description: IDL.Text,
    kitchen: IDL.Text,
    amenities: IDL.Vec(IDL.Text),
    website: IDL.Text,
    approved: IDL.Bool,
    longitude: IDL.Text,
    music_genre: IDL.Text,
    address: Address,
    contact_info: IDL.Text,
    dancing: IDL.Text,
    weekly_events: IDL.Text,
    date_submitted: IDL.Int,
    rejected: IDL.Bool,
    highlight_quote: IDL.Text,
    last_modified: IDL.Int,
    rating: IDL.Float64,
    phone_number: IDL.Text,
    cover_charge: IDL.Text,
    hours_of_operation: IDL.Text,
    venue_type: IDL.Text,
    group_discount: IDL.Text,
    submitted_by: IDL.Text,
    coordinator: IDL.Text,
  });
  return IDL.Service({ getApprovedVenues: IDL.Func([], [IDL.Vec(Venue)], ["query"]) });
};

const agent = await HttpAgent.create({ host: HOST });
const actor = Actor.createActor(idlFactory, { agent, canisterId: CANISTER_ID });
const venues = await actor.getApprovedVenues();

const plain = JSON.parse(
  JSON.stringify(venues, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
);
writeFileSync("venues-export.json", JSON.stringify(plain, null, 2));
console.log(`Saved ${plain.length} approved venue(s) to venues-export.json`);
console.log("Next: npm run venues:sql");
