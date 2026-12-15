import type { ReactNode } from "react";
import { useApp } from "../app-state";
import { usePlayer } from "../player";
import { nowDisplay } from "../display";
import { Link, useRouter } from "../router";
import { BackIcon, CalendarIcon, MoreIcon, PauseIcon, PinIcon, PlayIcon, RadioIcon } from "./Icons";

const TABS = [
  { to: "/", label: "Live", Icon: RadioIcon, match: (p: string) => p === "/" },
  { to: "/schedule", label: "Schedule", Icon: CalendarIcon, match: (p: string) => p.startsWith("/schedule") },
  { to: "/venues", label: "Venues", Icon: PinIcon, match: (p: string) => p.startsWith("/venues") },
  { to: "/more", label: "More", Icon: MoreIcon, match: (p: string) => p.startsWith("/more") || p.startsWith("/admin") },
];

export function BottomNav() {
  const { path } = useRouter();
  return (
    <nav className="bottom-nav glass" aria-label="Main">
      {TABS.map(({ to, label, Icon, match }) => {
        const active = match(path);
        return (
          <Link key={to} to={to} className={`tab${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
            <Icon size={22} />
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** Compact player shown above the tab bar on every screen except Live. */
export function MiniPlayer() {
  const { path } = useRouter();
  const { status, toggle, np } = usePlayer();
  if (path === "/") return null;
  const playing = status === "playing" || status === "loading";
  const d = nowDisplay(np);
  return (
    <div className="mini-player glass">
      <img src={d.art} alt="" className="mini-art" />
      <div className="mini-text">
        <div className="mini-title">
          {d.isLive && <span className="mini-live">LIVE</span>}
          {d.title}
        </div>
        <div className="mini-sub">{d.isLive ? d.subtitle : np?.track?.artist || "Live African Rhumba"}</div>
      </div>
      <button className="icon-btn primary" onClick={toggle} aria-label={playing ? "Stop" : "Play live radio"}>
        {status === "loading" ? <span className="spinner" /> : playing ? <PauseIcon size={20} /> : <PlayIcon size={20} />}
      </button>
    </div>
  );
}

export function Toast() {
  const { toastMsg } = useApp();
  if (!toastMsg) return null;
  return (
    <div className="toast" role="status">
      {toastMsg}
    </div>
  );
}

export function Screen({ title, back, children, action }: { title: string; back?: string; children: ReactNode; action?: ReactNode }) {
  const { navigate } = useRouter();
  return (
    <main className="screen">
      <header className="screen-head">
        {back && (
          <button className="icon-btn" onClick={() => (history.length > 1 ? history.back() : navigate(back))} aria-label="Back">
            <BackIcon />
          </button>
        )}
        <h1>{title}</h1>
        <div className="head-action">{action}</div>
      </header>
      {children}
    </main>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function ErrorBox({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div className="error-box" role="alert">
      <span>{children}</span>
      {onRetry && (
        <button className="btn small ghost" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
