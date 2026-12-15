import { useState, type FormEvent } from "react";
import { api } from "../api";
import { useApp } from "../app-state";
import { usePlayer } from "../player";
import { nowDisplay } from "../display";
import { isIos, isStandalone } from "../push";
import { ClockIcon, MoonIcon, MusicIcon, PauseIcon, PlayIcon, ShareIcon, VolumeIcon, XIcon } from "../components/Icons";

function timeAgo(sec: number): string {
  const m = Math.round((Date.now() / 1000 - sec) / 60);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ago`;
}

export function LiveScreen() {
  const { status, toggle, np, volume, setVolume, error, sleepAt, setSleep } = usePlayer();
  const { user, openSignIn, toast } = useApp();
  const [requestOpen, setRequestOpen] = useState(false);
  const playing = status === "playing" || status === "loading";
  const t = np?.track;
  const d = nowDisplay(np);
  const iosInstalled = isIos() && isStandalone();

  const share = async () => {
    const data = {
      title: "Mawalking Radio",
      text: d.isLive ? `${d.title} is live on Mawalking Radio` : t ? `Listening to ${t.title} by ${t.artist} on Mawalking Radio` : "Live African Rhumba 24/7",
      url: location.origin,
    };
    try {
      if (navigator.share) await navigator.share(data);
      else {
        await navigator.clipboard.writeText(`${data.text} ${data.url}`);
        toast("Link copied");
      }
    } catch {}
  };

  const sleepLabel = sleepAt ? `Stops in ${Math.max(1, Math.round((sleepAt - Date.now()) / 60000))} min` : "Sleep timer";

  return (
    <main className="screen live">
      <header className="brand">
        <img src="/icons/logo-256.png" alt="" width={40} height={40} />
        <div>
          <div className="brand-name">Mawalking Radio</div>
          <div className="brand-sub">Live African Rhumba 24/7</div>
        </div>
        <span className={`on-air${d.isLive ? " live" : np?.isOnline === false ? " off" : ""}`}>
          <i /> {d.isLive ? "LIVE DJ" : np?.isOnline === false ? "OFF AIR" : "ON AIR"}
        </span>
      </header>

      <section className={`now glass${d.isLive ? " is-live" : ""}`}>
        <div className={`art-wrap${playing ? " spinning" : ""}`}>
          <img src={d.art} alt={d.isLive ? `${d.title}, live` : t ? `Album art for ${t.title}` : "Mawalking Radio"} className="art" />
        </div>
        {d.isLive ? (
          <div className="label live-label">
            <i /> Live now
          </div>
        ) : (
          <div className="label">Now playing</div>
        )}
        <h1 className="track-title">{d.title}</h1>
        <div className="track-artist">{d.subtitle}</div>
        {d.since && <div className="live-since mono">{d.since}</div>}

        <button className={`play-btn${playing ? " on" : ""}`} onClick={toggle} aria-label={playing ? "Stop" : "Play live radio"}>
          {status === "loading" ? <span className="spinner big" /> : playing ? <PauseIcon size={36} /> : <PlayIcon size={36} />}
        </button>
        {status === "interrupted" && (
          <p className="notice" role="status">
            Your phone paused the stream. Tap play to keep listening.
            {iosInstalled && " On iPhone, apps added to the Home Screen can't keep playing while the screen is locked. For background listening, open the app in Safari instead."}
          </p>
        )}
        {error && <p className="form-error">{error}</p>}

        <div className="volume">
          <VolumeIcon size={18} />
          <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => setVolume(Number(e.target.value))} aria-label="Volume" />
        </div>

        <div className="chip-row">
          <button className="chip" onClick={() => (user ? setRequestOpen(true) : openSignIn("Sign in to send a song request."))}>
            <MusicIcon size={16} /> Request a song
          </button>
          <SleepButton label={sleepLabel} active={!!sleepAt} onPick={setSleep} />
          <button className="chip" onClick={share}>
            <ShareIcon size={16} /> Share
          </button>
        </div>
        {np && np.listeners > 0 && <div className="listeners mono">{np.listeners} listening now</div>}
      </section>

      {np?.next && !d.isLive && (
        <section className="glass card-pad">
          <div className="label">Up next</div>
          <div className="row">
            <img src={np.next.art || "/icons/logo-256.png"} alt="" className="thumb" />
            <div>
              <div className="strong">{np.next.title}</div>
              <div className="muted">{np.next.artist}</div>
            </div>
          </div>
        </section>
      )}

      {!!np?.history.length && (
        <section className="glass card-pad">
          <div className="label">
            <ClockIcon size={14} /> Recently played
          </div>
          <ul className="list">
            {np.history.slice(0, 6).map((h, i) => (
              <li key={i} className="row">
                <img src={h.art || "/icons/logo-256.png"} alt="" className="thumb small" loading="lazy" />
                <div className="grow">
                  <div className="strong">{h.title}</div>
                  <div className="muted">{h.artist}</div>
                </div>
                <span className="mono muted small">{timeAgo(h.playedAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {requestOpen && <RequestSheet onClose={() => setRequestOpen(false)} />}
    </main>
  );
}

function SleepButton({ label, active, onPick }: { label: string; active: boolean; onPick: (m: number | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="menu-wrap">
      <button className={`chip${active ? " active" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <MoonIcon size={16} /> {label}
      </button>
      {open && (
        <div className="menu glass" role="menu">
          {[15, 30, 60, 90].map((m) => (
            <button key={m} role="menuitem" onClick={() => { onPick(m); setOpen(false); }}>
              {m} minutes
            </button>
          ))}
          {active && (
            <button role="menuitem" onClick={() => { onPick(null); setOpen(false); }}>
              Turn off
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function RequestSheet({ onClose }: { onClose: () => void }) {
  const { toast } = useApp();
  const [kind, setKind] = useState("song");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/requests", { method: "POST", body: { kind, text } });
      toast("Request sent. Thank you!");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <form className="sheet glass stack" role="dialog" aria-modal="true" aria-labelledby="req-title" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="sheet-head">
          <h2 id="req-title">Request a song</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <XIcon />
          </button>
        </div>
        <div className="seg" role="radiogroup" aria-label="Request type">
          {["song", "artist", "show"].map((k) => (
            <button type="button" key={k} role="radio" aria-checked={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>
              {k[0].toUpperCase() + k.slice(1)}
            </button>
          ))}
        </div>
        <label className="field">
          <span>{kind === "song" ? "Song and artist" : kind === "artist" ? "Artist" : "Show idea"}</span>
          <textarea rows={3} maxLength={500} required value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === "song" ? "e.g. Mario – Franco & TPOK Jazz" : ""} />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="btn primary block" disabled={busy || !text.trim()}>
          {busy ? "Sending…" : "Send request"}
        </button>
      </form>
    </div>
  );
}
