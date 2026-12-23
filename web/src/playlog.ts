// A small on-device log of what the player and the phone did (play, pause, stall, screen lock…).
// It lives only in this browser's storage and is shown under More → Playback log, so we can see
// exactly why music stopped on a real iPhone.

const KEY = "mw_playlog";
const MAX = 80;

export interface LogEntry {
  t: number; // time
  e: string; // what happened
  s: "visible" | "hidden"; // was the app on screen?
}

export function playLog(event: string) {
  try {
    const list: LogEntry[] = JSON.parse(localStorage.getItem(KEY) || "[]");
    list.push({ t: Date.now(), e: event, s: document.visibilityState === "visible" ? "visible" : "hidden" });
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch {}
}

export function readPlayLog(): LogEntry[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
}

export function clearPlayLog() {
  try {
    localStorage.removeItem(KEY);
  } catch {}
}

export function formatPlayLog(list: LogEntry[]) {
  return list
    .map((x) => `${new Date(x.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}  ${x.s === "hidden" ? "[bg]" : "    "}  ${x.e}`)
    .join("\n");
}
