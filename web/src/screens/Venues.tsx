import { useMemo, useState } from "react";
import { api, type Venue } from "../api";
import { useApp, useLoad } from "../app-state";
import { Empty, ErrorBox, Screen } from "../components/Chrome";
import { ClockIcon, GlobeIcon, LocateIcon, PhoneIcon, PinIcon, PlusIcon, SearchIcon } from "../components/Icons";
import { VenueForm } from "../components/VenueForm";
import { Link, useRouter } from "../router";

type Coords = { lat: number; lng: number };

function getPosition(): Promise<Coords> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("Location isn't available on this device."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => reject(new Error(e.code === 1 ? "Location permission was denied. You can still browse all venues." : "Couldn't get your location.")),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
    );
  });
}

export function VenuesScreen() {
  const { user, openSignIn } = useApp();
  const { navigate } = useRouter();
  const [coords, setCoords] = useState<Coords | null>(null);
  const [radius, setRadius] = useState(25);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState("");
  const [q, setQ] = useState("");

  const { data, error, loading, reload } = useLoad(
    () => api<Venue[]>(coords ? `/api/venues?lat=${coords.lat}&lng=${coords.lng}&radius=${radius}` : "/api/venues"),
    [coords?.lat, coords?.lng, radius],
  );

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return data || [];
    return (data || []).filter((v) => [v.name, v.city, v.state, v.venueType].join(" ").toLowerCase().includes(t));
  }, [data, q]);

  const nearMe = async () => {
    if (coords) {
      setCoords(null);
      return;
    }
    setLocating(true);
    setLocError("");
    try {
      setCoords(await getPosition());
    } catch (e) {
      setLocError((e as Error).message);
    } finally {
      setLocating(false);
    }
  };

  const addVenue = () => (user ? navigate("/venues/submit") : openSignIn("Sign in to suggest a venue. We review every submission."));

  return (
    <Screen
      title="Rhumba venues"
      action={
        <button className="btn small primary" onClick={addVenue}>
          <PlusIcon size={16} /> Add
        </button>
      }
    >
      <div className="toolbar">
        <label className="search">
          <SearchIcon size={18} />
          <input type="search" placeholder="Search by name or city" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search venues" />
        </label>
        <button className={`chip${coords ? " active" : ""}`} onClick={nearMe} disabled={locating} aria-pressed={!!coords}>
          <LocateIcon size={16} /> {locating ? "Locating…" : "Near me"}
        </button>
      </div>
      {coords && (
        <div className="chip-row">
          {[10, 25, 50, 100].map((r) => (
            <button key={r} className={`chip small${radius === r ? " active" : ""}`} onClick={() => setRadius(r)}>
              {r} mi
            </button>
          ))}
        </div>
      )}
      {locError && <p className="form-error">{locError}</p>}
      {error && <ErrorBox onRetry={reload}>{error}</ErrorBox>}
      {loading && !data && <div className="skeleton-list" aria-label="Loading" />}
      {data && !shown.length && (
        <Empty>
          {coords ? `No venues within ${radius} miles yet.` : q ? "No venues match that search." : "No venues yet."}{" "}
          Know a great Rhumba spot?{" "}
          <button className="link-btn" onClick={addVenue}>
            Suggest it
          </button>
          .
        </Empty>
      )}
      <ul className="venue-list">
        {shown.map((v) => (
          <li key={v.id}>
            <Link to={`/venues/${v.id}`} className="venue-card glass">
              <div className="grow">
                <div className="strong">{v.name}</div>
                <div className="muted small">
                  <PinIcon size={13} /> {[v.city, v.state].filter(Boolean).join(", ")}
                  {v.venueType && ` · ${v.venueType[0].toUpperCase()}${v.venueType.slice(1)}`}
                </div>
                {v.weeklyEvents && <div className="small clamp">{v.weeklyEvents}</div>}
              </div>
              {v.distanceMiles != null && <span className="badge mono">{v.distanceMiles} mi</span>}
            </Link>
          </li>
        ))}
      </ul>
    </Screen>
  );
}

export function VenueDetailScreen({ id }: { id: string }) {
  const { data: v, error, loading, reload } = useLoad(() => api<Venue>(`/api/venues/${encodeURIComponent(id)}`), [id]);
  const address = v ? [v.street, v.city, [v.state, v.postalCode].filter(Boolean).join(" "), v.country !== "US" ? v.country : ""].filter(Boolean).join(", ") : "";
  const mapsUrl = v
    ? v.latitude != null
      ? `https://www.google.com/maps/search/?api=1&query=${v.latitude},${v.longitude}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name}, ${address}`)}`
    : "";
  return (
    <Screen title={v?.name || "Venue"} back="/venues">
      {loading && !v && <div className="skeleton-list" />}
      {error && <ErrorBox onRetry={reload}>{error}</ErrorBox>}
      {v && (
        <div className="stack">
          <section className="glass card-pad stack">
            <div className="chip-row wrap">
              {v.venueType && <span className="badge">{v.venueType}</span>}
              {v.musicGenre && <span className="badge">{v.musicGenre}</span>}
              {v.familyFriendly && <span className="badge green">Family friendly</span>}
            </div>
            {v.description && <p>{v.description}</p>}
            <a className="detail-row" href={mapsUrl} target="_blank" rel="noopener noreferrer">
              <PinIcon size={18} /> <span>{address}</span>
            </a>
            {v.phone && (
              <a className="detail-row" href={`tel:${v.phone.replace(/[^\d+]/g, "")}`}>
                <PhoneIcon size={18} /> <span>{v.phone}</span>
              </a>
            )}
            {v.website && (
              <a className="detail-row" href={v.website} target="_blank" rel="noopener noreferrer nofollow">
                <GlobeIcon size={18} /> <span>{v.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}</span>
              </a>
            )}
            {v.hours && (
              <div className="detail-row">
                <ClockIcon size={18} /> <span className="pre">{v.hours}</span>
              </div>
            )}
          </section>
          {(v.weeklyEvents || v.coverCharge || v.amenities.length > 0) && (
            <section className="glass card-pad stack">
              {v.weeklyEvents && (
                <div>
                  <div className="label">Rhumba nights</div>
                  <p className="pre">{v.weeklyEvents}</p>
                </div>
              )}
              {v.coverCharge && (
                <div>
                  <div className="label">Cover charge</div>
                  <p>{v.coverCharge}</p>
                </div>
              )}
              {v.amenities.length > 0 && (
                <div>
                  <div className="label">Amenities</div>
                  <div className="chip-row wrap">
                    {v.amenities.map((a) => (
                      <span key={a} className="badge">
                        {a}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
          <a className="btn primary block" href={mapsUrl} target="_blank" rel="noopener noreferrer">
            Get directions
          </a>
        </div>
      )}
    </Screen>
  );
}

export function SubmitVenueScreen() {
  const { user, userLoaded, openSignIn, toast } = useApp();
  const { navigate } = useRouter();
  const mine = useLoad(() => (user ? api<{ recentCount: number; limit: number; venues: Venue[] }>("/api/my/venues") : Promise.resolve(null)), [user?.id]);

  if (userLoaded && !user)
    return (
      <Screen title="Suggest a venue" back="/venues">
        <Empty>
          Please sign in to suggest a venue.{" "}
          <button className="btn primary" onClick={() => openSignIn()}>
            Sign in
          </button>
        </Empty>
      </Screen>
    );

  const limitReached = mine.data && mine.data.recentCount >= mine.data.limit && !user?.isAdmin;
  return (
    <Screen title="Suggest a venue" back="/venues">
      <p className="muted intro">
        Share a place where people dance to Rhumba. We review every suggestion before it appears in the app.
        {mine.data && !user?.isAdmin && ` (${mine.data.recentCount} of ${mine.data.limit} suggestions used in the last 30 days.)`}
      </p>
      {limitReached ? (
        <Empty>You've reached the limit of {mine.data!.limit} suggestions in 30 days. Thank you for all of them!</Empty>
      ) : (
        <VenueForm
          submitLabel="Submit for review"
          onSubmit={async (v) => {
            await api("/api/venues", { method: "POST", body: v });
            toast("Thanks! Your venue was sent for review.");
            navigate("/venues");
          }}
        />
      )}
      {!!mine.data?.venues.length && (
        <section className="stack mine">
          <h2 className="day-label">Your suggestions</h2>
          <ul className="glass list">
            {mine.data.venues.map((v) => (
              <li key={v.id} className="row">
                <div className="grow">
                  <div className="strong">{v.name}</div>
                  <div className="muted small">{[v.city, v.state].filter(Boolean).join(", ")}</div>
                </div>
                <span className={`badge ${v.status === "approved" ? "green" : v.status === "rejected" ? "red" : ""}`}>{v.status === "pending" ? "In review" : v.status}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Screen>
  );
}
