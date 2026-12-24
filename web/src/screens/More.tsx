import { useEffect, useState } from "react";
import { api } from "../api";
import { useApp } from "../app-state";
import { BellIcon, DownloadIcon, GlobeIcon, ShieldIcon, UserIcon } from "../components/Icons";
import { Screen } from "../components/Chrome";
import { currentSubscription, disableAlerts, enableAlerts, isStandalone, pushSupport, type PushSupport } from "../push";
import { Link } from "../router";
import { clearPlayLog, formatPlayLog, readPlayLog } from "../playlog";

// Captured early in main.tsx so the browser's install prompt isn't missed.
export const installPrompt: { event: any } = { event: null };

export function MoreScreen() {
  const { user, setUser, openSignIn, toast } = useApp();
  return (
    <Screen title="More">
      <section className="glass card-pad stack">
        <div className="row">
          <span className="avatar">
            <UserIcon />
          </span>
          <div className="grow">
            {user ? (
              <>
                <div className="strong">{user.name || "Signed in"}</div>
                <div className="muted small">
                  {user.email}
                  {user.isAdmin && <span className="badge green"> Admin</span>}
                </div>
              </>
            ) : (
              <>
                <div className="strong">Not signed in</div>
                <div className="muted small">Sign in to suggest venues and request songs.</div>
              </>
            )}
          </div>
          {user ? (
            <button
              className="btn small ghost"
              onClick={async () => {
                await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
                setUser(null);
                toast("Signed out");
              }}
            >
              Sign out
            </button>
          ) : (
            <button className="btn small primary" onClick={() => openSignIn()}>
              Sign in
            </button>
          )}
        </div>
      </section>

      {user?.isAdmin && (
        <Link to="/admin" className="glass card-pad row nav-row">
          <ShieldIcon />
          <div className="grow">
            <div className="strong">Admin panel</div>
            <div className="muted small">Review venues, song requests and alerts</div>
          </div>
          <span aria-hidden="true">›</span>
        </Link>
      )}

      <AlertsCard />
      <InstallCard />
      <PlaybackLogCard />

      <section className="glass card-pad stack about">
        <div className="label">About</div>
        <p>
          Mawalking Radio plays African Rhumba 24/7: Congolese Rhumba, Soukous, Ndombolo and more. Find venues where the music lives, and tell us about the ones we're missing.
        </p>
        <a className="detail-row" href="https://www.mawalkingradio.com" target="_blank" rel="noopener noreferrer">
          <GlobeIcon size={18} /> www.mawalkingradio.com
        </a>
        <a className="detail-row" href="mailto:info@mawalkingradio.com">
          ✉ info@mawalkingradio.com
        </a>
      </section>
    </Screen>
  );
}

function AlertsCard() {
  const { config, toast } = useApp();
  const [support, setSupport] = useState<PushSupport>("unsupported");
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setSupport(pushSupport());
    currentSubscription().then((s) => setOn(!!s && Notification.permission === "granted")).catch(() => {});
  }, []);

  const flip = async () => {
    setBusy(true);
    setError("");
    try {
      if (on) {
        await disableAlerts();
        setOn(false);
        toast("Track alerts turned off");
      } else {
        await enableAlerts(config?.vapidPublicKey || "");
        setOn(true);
        toast("Track alerts on. You'll hear about each new song.");
      }
    } catch (e) {
      setError((e as Error).message);
      setSupport(pushSupport());
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="glass card-pad stack">
      <div className="row">
        <BellIcon />
        <div className="grow">
          <div className="strong">Track alerts</div>
          <div className="muted small">A quiet notification when a new song starts.</div>
        </div>
        {support === "supported" && (
          <button className={`toggle${on ? " on" : ""}`} role="switch" aria-checked={on} aria-label="Track alerts" onClick={flip} disabled={busy}>
            <i />
          </button>
        )}
      </div>
      {support === "needs-install" && <p className="fine">On iPhone and iPad, add the app to your Home Screen first (see below), then open it from there to turn on alerts.</p>}
      {support === "denied" && <p className="fine">Notifications are blocked for this site. Allow them in your browser's site settings, then come back here.</p>}
      {support === "unsupported" && <p className="fine">This browser doesn't support notifications.</p>}
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}

function InstallCard() {
  const [installed, setInstalled] = useState(isStandalone());
  const [, force] = useState(0);
  useEffect(() => {
    const onReady = () => force((n) => n + 1);
    const onInstalled = () => setInstalled(true);
    addEventListener("mw-install-ready", onReady);
    addEventListener("appinstalled", onInstalled);
    return () => {
      removeEventListener("mw-install-ready", onReady);
      removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  if (installed) return null;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  return (
    <section className="glass card-pad stack">
      <div className="row">
        <DownloadIcon />
        <div className="grow">
          <div className="strong">Install the app</div>
          <div className="muted small">Open Mawalking Radio from your home screen, like any other app.</div>
        </div>
        {installPrompt.event && (
          <button
            className="btn small primary"
            onClick={async () => {
              installPrompt.event.prompt();
              const r = await installPrompt.event.userChoice;
              if (r.outcome === "accepted") setInstalled(true);
              installPrompt.event = null;
              force((n) => n + 1);
            }}
          >
            Install
          </button>
        )}
      </div>
      {!installPrompt.event && (
        <p className="fine">
          {ios ? (
            <>In Safari, tap the Share button, then <b>Add to Home Screen</b>.</>
          ) : (
            <>Use your browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</>
          )}
        </p>
      )}
    </section>
  );
}

/** What the player and the phone did recently. Helps track down why music stopped. */
function PlaybackLogCard() {
  const { toast } = useApp();
  const [text, setText] = useState("");
  const refresh = () => setText(formatPlayLog(readPlayLog()).split("\n").reverse().join("\n"));
  useEffect(refresh, []);
  return (
    <section className="glass card-pad stack playlog">
      <details onToggle={refresh}>
        <summary>Playback log</summary>
        <p className="muted">Newest first. [bg] means the app was off screen or the phone was locked.</p>
        <pre>{text || "Nothing logged yet. Play the radio first."}</pre>
        <div className="row">
          <button
            className="btn small primary"
            onClick={() =>
              navigator.clipboard?.writeText(text).then(
                () => toast("Playback log copied"),
                () => toast("Couldn't copy. Take a screenshot instead."),
              )
            }
          >
            Copy
          </button>
          <button
            className="btn small ghost"
            onClick={() => {
              clearPlayLog();
              refresh();
            }}
          >
            Clear
          </button>
        </div>
      </details>
    </section>
  );
}
