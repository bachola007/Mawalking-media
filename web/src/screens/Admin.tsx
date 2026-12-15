import { useState } from "react";
import { api, type Venue } from "../api";
import { useApp, useLoad } from "../app-state";
import { Empty, ErrorBox, Screen } from "../components/Chrome";
import { CheckIcon, EditIcon, TrashIcon, XIcon } from "../components/Icons";
import { VenueForm } from "../components/VenueForm";
import { currentSubscription } from "../push";

type Tab = "pending" | "approved" | "rejected" | "requests" | "alerts" | "activity";
const TABS: { id: Tab; label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "approved", label: "Approved" },
  { id: "rejected", label: "Rejected" },
  { id: "requests", label: "Requests" },
  { id: "alerts", label: "Alerts" },
  { id: "activity", label: "Activity" },
];

const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function AdminScreen() {
  const { user, userLoaded, openSignIn } = useApp();
  const [tab, setTab] = useState<Tab>("pending");

  if (!userLoaded) return <Screen title="Admin" back="/more"><div className="skeleton-list" /></Screen>;
  if (!user)
    return (
      <Screen title="Admin" back="/more">
        <Empty>
          Please sign in with your admin email.{" "}
          <button className="btn primary" onClick={() => openSignIn()}>
            Sign in
          </button>
        </Empty>
      </Screen>
    );
  if (!user.isAdmin)
    return (
      <Screen title="Admin" back="/more">
        <Empty>
          You're signed in as <b>{user.email}</b>, which isn't an admin account. Admins are set by email address in the app's settings (ADMIN_EMAILS).
        </Empty>
      </Screen>
    );

  return (
    <Screen title="Admin" back="/more">
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {(tab === "pending" || tab === "approved" || tab === "rejected") && <VenueAdminList key={tab} status={tab} />}
      {tab === "requests" && <Requests />}
      {tab === "alerts" && <Alerts />}
      {tab === "activity" && <Activity />}
    </Screen>
  );
}

function VenueAdminList({ status }: { status: "pending" | "approved" | "rejected" }) {
  const { toast } = useApp();
  const { data, error, loading, reload, setData } = useLoad(() => api<Venue[]>(`/api/admin/venues?status=${status}`), [status]);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const act = async (id: string, fn: () => Promise<unknown>, msg: string, remove = true) => {
    setBusy(id);
    try {
      await fn();
      toast(msg);
      if (remove) setData((d) => (d || []).filter((v) => v.id !== id));
      else reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (loading && !data) return <div className="skeleton-list" />;
  if (error) return <ErrorBox onRetry={reload}>{error}</ErrorBox>;
  if (!data?.length) return <Empty>{status === "pending" ? "Nothing waiting for review. 🎉" : `No ${status} venues.`}</Empty>;

  return (
    <ul className="stack admin-list">
      {data.map((v) => (
        <li key={v.id} className="glass card-pad stack">
          {editing === v.id ? (
            <>
              <VenueForm
                initial={v}
                showCoordinates
                submitLabel="Save changes"
                onSubmit={async (input) => {
                  await api(`/api/admin/venues/${v.id}`, { method: "PUT", body: input });
                  setEditing(null);
                  toast("Saved");
                  reload();
                }}
              />
              <button className="btn ghost block" onClick={() => setEditing(null)}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <div className="row">
                <div className="grow">
                  <div className="strong">{v.name}</div>
                  <div className="muted small">
                    {[v.street, v.city, v.state].filter(Boolean).join(", ")}
                    {v.latitude == null && <span className="badge red"> No map location</span>}
                  </div>
                </div>
                <span className="mono muted small">{dateFmt.format(v.createdAt)}</span>
              </div>
              {v.description && <p className="small clamp">{v.description}</p>}
              <div className="muted small">
                {v.submittedBy ? `Submitted by ${v.submittedBy}` : "Imported"}
                {v.website && (
                  <>
                    {" · "}
                    <a href={v.website} target="_blank" rel="noopener noreferrer nofollow">
                      website
                    </a>
                  </>
                )}
                {v.phone && ` · ${v.phone}`}
              </div>
              <div className="chip-row wrap">
                {status !== "approved" && (
                  <button className="btn small primary" disabled={busy === v.id} onClick={() => act(v.id, () => api(`/api/admin/venues/${v.id}/approve`, { method: "POST", body: {} }), "Approved. It's live in the app.")}>
                    <CheckIcon size={16} /> Approve
                  </button>
                )}
                {status !== "rejected" && (
                  <button className="btn small ghost" disabled={busy === v.id} onClick={() => act(v.id, () => api(`/api/admin/venues/${v.id}/reject`, { method: "POST", body: {} }), status === "approved" ? "Hidden from the app" : "Rejected")}>
                    <XIcon size={16} /> {status === "approved" ? "Unpublish" : "Reject"}
                  </button>
                )}
                <button className="btn small ghost" onClick={() => setEditing(v.id)}>
                  <EditIcon size={16} /> Edit
                </button>
                <button
                  className={`btn small ${confirmDelete === v.id ? "danger" : "ghost"}`}
                  disabled={busy === v.id}
                  onClick={() => (confirmDelete === v.id ? act(v.id, () => api(`/api/admin/venues/${v.id}`, { method: "DELETE" }), "Deleted") : setConfirmDelete(v.id))}
                  onBlur={() => setConfirmDelete(null)}
                >
                  <TrashIcon size={16} /> {confirmDelete === v.id ? "Tap again to delete" : "Delete"}
                </button>
              </div>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function Requests() {
  const { data, error, loading, reload, setData } = useLoad(() => api<{ id: number; kind: string; text: string; createdAt: number; handled: number; email: string | null }[]>("/api/admin/requests"));
  if (loading && !data) return <div className="skeleton-list" />;
  if (error) return <ErrorBox onRetry={reload}>{error}</ErrorBox>;
  if (!data?.length) return <Empty>No song requests yet.</Empty>;
  return (
    <ul className="glass list">
      {data.map((r) => (
        <li key={r.id} className={`row${r.handled ? " dim" : ""}`}>
          <div className="grow">
            <div className="strong">
              <span className="badge">{r.kind}</span> {r.text}
            </div>
            <div className="muted small">
              {r.email || "unknown"} · {dateFmt.format(r.createdAt)}
            </div>
          </div>
          {!r.handled && (
            <button
              className="btn small ghost"
              onClick={async () => {
                await api(`/api/admin/requests/${r.id}/handled`, { method: "POST", body: {} });
                setData((d) => (d || []).map((x) => (x.id === r.id ? { ...x, handled: 1 } : x)));
              }}
            >
              Done
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Alerts() {
  const { toast } = useApp();
  const { data, error, loading, reload } = useLoad(() =>
    api<{ enabled: boolean; subscribers: number; batchSize: number; lastTrack: string | null; lastCheck: number; keysSet: boolean }>("/api/admin/push"),
  );
  const [busy, setBusy] = useState(false);
  const [diagnosis, setDiagnosis] = useState<string[] | null>(null);
  if (loading && !data) return <div className="skeleton-list" />;
  if (error || !data) return <ErrorBox onRetry={reload}>{error || "Couldn't load"}</ErrorBox>;
  const perTrack = data.batchSize * 4;
  const checkStale = !!data.lastCheck && Date.now() - data.lastCheck > 5 * 60_000;
  return (
    <section className="glass card-pad stack">
      <div className="row">
        <div className="grow">
          <div className="strong">Track alerts {data.enabled ? "on" : "off"}</div>
          <div className="muted small">
            {data.subscribers} device{data.subscribers === 1 ? "" : "s"} subscribed
            {data.lastTrack && ` · Last track: ${data.lastTrack}`}
          </div>
        </div>
        <button
          className={`toggle${data.enabled ? " on" : ""}`}
          role="switch"
          aria-checked={data.enabled}
          aria-label="Track alerts for everyone"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await api("/api/admin/push", { method: "POST", body: { enabled: !data.enabled } }).catch((e) => toast(e.message));
            setBusy(false);
            reload();
          }}
        >
          <i />
        </button>
      </div>
      {!data.keysSet && (
        <p className="form-error">
          Push keys aren't set up on the server: VAPID_PUBLIC_KEY in wrangler.jsonc or the VAPID_PRIVATE_JWK secret is missing. See DEPLOY.md step 4, then deploy again.
        </p>
      )}
      <p className={`small ${checkStale ? "form-error" : "muted"}`}>
        {data.lastCheck
          ? `Track check last ran ${Math.max(0, Math.round((Date.now() - data.lastCheck) / 60000))} min ago${checkStale ? ". It should run every minute: check that the cron trigger is on (Cloudflare dashboard → the Worker → Settings → Triggers)." : "."}`
          : "The once-a-minute track check hasn't run yet. It starts within a few minutes of a deploy. If it never does, check Triggers in the Cloudflare dashboard."}
      </p>
      <p className="fine">
        Alerts go out at {data.batchSize} devices per minute, so about {perTrack} devices hear about each ~4-minute song.
        {data.subscribers > perTrack && " You have more subscribers than that: they take turns. Upgrading to Workers Paid and raising PUSH_BATCH_SIZE lets everyone get every alert."}
      </p>
      <div className="chip-row wrap">
        <button
          className="btn small primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const sub = await currentSubscription();
              if (!sub) {
                setDiagnosis(["This device isn't subscribed. Turn on Track alerts under More first (on iPhone, from the app on your Home Screen)."]);
                return;
              }
              const r = await api<{ sent: number; total: number; results: TestResult[] }>("/api/admin/push/test", { method: "POST", body: { endpoint: sub.endpoint } });
              setDiagnosis(r.results.map(explainPush));
            } catch (e) {
              setDiagnosis([(e as Error).message]);
            } finally {
              setBusy(false);
            }
          }}
        >
          Send me a test alert
        </button>
        <button
          className="btn small ghost"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await api<{ changed: boolean; sent: number }>("/api/admin/push/check", { method: "POST", body: {} });
              toast(r.changed ? `New track found, ${r.sent} alerts sent` : `No new track (sent ${r.sent})`);
              reload();
            } catch (e) {
              toast((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Check for new track now
        </button>
      </div>
      {diagnosis && (
        <ul className="diagnosis" role="status">
          {diagnosis.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

type TestResult = { result: "ok" | "gone" | "error"; status: number; reason: string; host: string };

/** Turns a push service's reply into a plain-English next step. */
function explainPush(r: TestResult): string {
  const svc = r.host.includes("apple") ? "Apple" : r.host.includes("google") ? "Google" : r.host.includes("mozilla") ? "Firefox" : r.host.includes("windows") ? "Microsoft" : r.host;
  if (r.result === "ok") return `✓ ${svc} accepted the alert. It should appear on this device within a few seconds. If it doesn't, check the phone's notification settings for this app, and Focus / Do Not Disturb.`;
  if (r.result === "gone") return `${svc} says this device's subscription has expired. Turn Track alerts off and on again under More.`;
  if (/VapidPkHashMismatch|BadJwtToken|InvalidProviderToken|UnauthorizedRegistration/i.test(r.reason) || r.status === 401 || r.status === 403)
    return `${svc} rejected the server's push key (${r.status}${r.reason ? ` ${r.reason}` : ""}). This usually means the push keys changed after this device subscribed, or the public and private keys don't belong together. Make sure VAPID_PUBLIC_KEY and the VAPID_PRIVATE_JWK secret both come from the same "npm run vapid" run, deploy, then turn Track alerts off and on again on each device.`;
  if (r.status === 0) return `Couldn't reach ${svc}'s push service: ${r.reason || "network error"}. Try again in a minute.`;
  return `${svc} refused the alert (${r.status}${r.reason ? ` ${r.reason}` : ""}). Cloudflare's Logs for the Worker show the full reply.`;
}

function Activity() {
  const { data, error, loading, reload } = useLoad(() => api<{ id: number; at: number; actor: string; action: string; details: string }[]>("/api/admin/audit"));
  if (loading && !data) return <div className="skeleton-list" />;
  if (error) return <ErrorBox onRetry={reload}>{error}</ErrorBox>;
  if (!data?.length) return <Empty>No activity yet.</Empty>;
  return (
    <ul className="glass list">
      {data.map((a) => (
        <li key={a.id} className="row">
          <div className="grow">
            <div className="strong">{a.action.replace(/-/g, " ")}</div>
            <div className="muted small">
              {a.actor}
              {a.details && ` · ${a.details}`}
            </div>
          </div>
          <span className="mono muted small">{dateFmt.format(a.at)}</span>
        </li>
      ))}
    </ul>
  );
}
