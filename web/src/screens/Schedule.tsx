import { api, type Show } from "../api";
import { useLoad } from "../app-state";
import { Empty, ErrorBox, Screen } from "../components/Chrome";

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function dayKey(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function ScheduleScreen() {
  const { data, error, loading, reload } = useLoad(() => api<Show[]>("/api/schedule"));
  const now = Date.now();
  const shows = (data || []).filter((s) => s.end > now - 60_000).sort((a, b) => a.start - b.start);

  const groups: { label: string; shows: Show[] }[] = [];
  for (const s of shows) {
    const k = dayKey(s.start);
    const today = dayKey(now);
    const tomorrow = dayKey(now + 86_400_000);
    const label = k === today ? "Today" : k === tomorrow ? "Tomorrow" : dayFmt.format(s.start);
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.shows.push(s);
    else groups.push({ label, shows: [s] });
  }

  return (
    <Screen title="Schedule">
      <p className="muted intro">Shows in your local time ({Intl.DateTimeFormat().resolvedOptions().timeZone.replace(/_/g, " ")}).</p>
      {loading && !data && <div className="skeleton-list" aria-label="Loading" />}
      {error && <ErrorBox onRetry={reload}>{error}</ErrorBox>}
      {data && !shows.length && <Empty>No scheduled shows right now. The music plays 24/7. Tap Live to listen.</Empty>}
      {groups.map((g) => (
        <section key={g.label} className="day">
          <h2 className="day-label">{g.label}</h2>
          <ul className="glass list shows">
            {g.shows.map((s) => {
              const live = s.isNow || (s.start <= now && s.end > now);
              return (
                <li key={s.id + s.start} className={`show${live ? " is-live" : ""}`}>
                  <div className="show-time mono">
                    {timeFmt.format(s.start)}
                    <span className="muted end">to {timeFmt.format(s.end)}</span>
                  </div>
                  <div className="grow">
                    <div className="strong">
                      {s.name} {live && <span className="badge live">On now</span>}
                    </div>
                    {s.description && <div className="muted small">{s.description}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </Screen>
  );
}
