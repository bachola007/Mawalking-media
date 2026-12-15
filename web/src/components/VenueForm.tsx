import { useState, type FormEvent } from "react";
import type { Venue } from "../api";
import { useApp } from "../app-state";

export type VenueInput = Omit<Venue, "id" | "status" | "createdAt" | "updatedAt" | "distanceMiles" | "submittedBy">;

const EMPTY: VenueInput = {
  name: "",
  description: "",
  street: "",
  city: "",
  state: "",
  country: "US",
  postalCode: "",
  latitude: null,
  longitude: null,
  phone: "",
  website: "",
  hours: "",
  musicGenre: "Rhumba",
  venueType: "bar",
  amenities: [],
  familyFriendly: false,
  coverCharge: "",
  weeklyEvents: "",
};

export function VenueForm({
  initial,
  submitLabel,
  onSubmit,
  showCoordinates = false,
}: {
  initial?: Partial<VenueInput>;
  submitLabel: string;
  onSubmit: (v: VenueInput) => Promise<void>;
  showCoordinates?: boolean;
}) {
  const { config } = useApp();
  const [v, setV] = useState<VenueInput>({ ...EMPTY, ...initial });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof VenueInput>(k: K, val: VenueInput[K]) => setV((p) => ({ ...p, [k]: val }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (v.website && !/^https?:\/\//i.test(v.website)) {
      setError("Website must start with http:// or https://");
      return;
    }
    setBusy(true);
    try {
      await onSubmit(v);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const text = (k: keyof VenueInput, label: string, props: Record<string, unknown> = {}) => (
    <label className="field">
      <span>{label}</span>
      <input value={(v[k] as string) ?? ""} onChange={(e) => set(k, e.target.value as never)} {...props} />
    </label>
  );

  return (
    <form className="stack venue-form" onSubmit={submit}>
      <fieldset className="glass card-pad stack">
        <legend>The venue</legend>
        {text("name", "Venue name *", { required: true, maxLength: 120 })}
        <label className="field">
          <span>Description</span>
          <textarea rows={3} maxLength={2000} value={v.description} onChange={(e) => set("description", e.target.value)} placeholder="What makes it a great Rhumba spot?" />
        </label>
        <div className="grid2">
          <label className="field">
            <span>Type</span>
            <select value={v.venueType} onChange={(e) => set("venueType", e.target.value)}>
              {(config?.venueTypes || ["bar", "restaurant", "club", "lounge", "event hall", "other"]).map((t) => (
                <option key={t} value={t}>
                  {t[0].toUpperCase() + t.slice(1)}
                </option>
              ))}
            </select>
          </label>
          {text("musicGenre", "Music", { maxLength: 60 })}
        </div>
      </fieldset>

      <fieldset className="glass card-pad stack">
        <legend>Address</legend>
        {text("street", "Street", { autoComplete: "street-address", maxLength: 200 })}
        <div className="grid2">
          {text("city", "City *", { required: true, maxLength: 100, autoComplete: "address-level2" })}
          {text("state", "State", { maxLength: 100, autoComplete: "address-level1" })}
        </div>
        <div className="grid2">
          {text("postalCode", "ZIP / postal code", { maxLength: 20, autoComplete: "postal-code" })}
          {text("country", "Country", { maxLength: 60 })}
        </div>
        {showCoordinates && (
          <div className="grid2">
            <label className="field">
              <span>Latitude</span>
              <input inputMode="decimal" value={v.latitude ?? ""} onChange={(e) => set("latitude", e.target.value === "" ? null : (e.target.value as unknown as number))} />
            </label>
            <label className="field">
              <span>Longitude</span>
              <input inputMode="decimal" value={v.longitude ?? ""} onChange={(e) => set("longitude", e.target.value === "" ? null : (e.target.value as unknown as number))} />
            </label>
          </div>
        )}
        {!showCoordinates && <p className="fine">We'll place it on the map from the address.</p>}
      </fieldset>

      <fieldset className="glass card-pad stack">
        <legend>Details</legend>
        <div className="grid2">
          {text("phone", "Phone", { type: "tel", maxLength: 40, autoComplete: "tel" })}
          {text("website", "Website", { type: "url", maxLength: 300, placeholder: "https://" })}
        </div>
        <label className="field">
          <span>Hours</span>
          <textarea rows={2} maxLength={500} value={v.hours} onChange={(e) => set("hours", e.target.value)} placeholder="e.g. Fri–Sat 9pm–3am" />
        </label>
        <label className="field">
          <span>Weekly Rhumba nights / events</span>
          <textarea rows={2} maxLength={1000} value={v.weeklyEvents} onChange={(e) => set("weeklyEvents", e.target.value)} placeholder="e.g. Live band every Saturday" />
        </label>
        {text("coverCharge", "Cover charge", { maxLength: 100, placeholder: "e.g. $10 after 10pm" })}
        <div className="field">
          <span>Amenities</span>
          <div className="chip-row wrap">
            {(config?.amenities || []).map((a) => {
              const on = v.amenities.includes(a);
              return (
                <button type="button" key={a} className={`chip${on ? " active" : ""}`} aria-pressed={on} onClick={() => set("amenities", on ? v.amenities.filter((x) => x !== a) : [...v.amenities, a])}>
                  {a}
                </button>
              );
            })}
          </div>
        </div>
        <label className="switch-row">
          <input type="checkbox" checked={v.familyFriendly} onChange={(e) => set("familyFriendly", e.target.checked)} />
          <span>Family friendly</span>
        </label>
      </fieldset>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <button className="btn primary block" disabled={busy}>
        {busy ? "Saving…" : submitLabel}
      </button>
    </form>
  );
}
