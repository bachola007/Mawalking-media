import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type NowPlaying } from "./api";
import { useApp } from "./app-state";
import { nowDisplay } from "./display";

/** interrupted = the phone paused or blocked playback; it resumes when the app is back on screen. */
type Status = "stopped" | "loading" | "playing" | "interrupted";

interface PlayerState {
  status: Status;
  error: string;
  np: NowPlaying | null;
  volume: number;
  setVolume: (v: number) => void;
  toggle: () => void;
  stop: () => void;
  sleepAt: number | null;
  setSleep: (minutes: number | null) => void;
}

const Ctx = createContext<PlayerState>(null as unknown as PlayerState);
const FALLBACK_STREAM = "https://www.mawalkingradio.app/listen/mawalking_radio/mawalkingRhumba";

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { config } = useApp();
  const audio = useRef<HTMLAudioElement | null>(null);
  const [status, setStatus] = useState<Status>("stopped");
  const [error, setError] = useState("");
  const [np, setNp] = useState<NowPlaying | null>(null);
  const [volume, setVol] = useState(() => {
    const v = Number(localStorage.getItem("mw_volume"));
    return Number.isFinite(v) && v > 0 && v <= 1 ? v : 0.9;
  });
  const [sleepAt, setSleepAt] = useState<number | null>(null);
  const retries = useRef(0);
  const wantPlay = useRef(false); // the listener wants audio; stays true through drops and reconnects
  const stoppingByUs = useRef(false);
  const connecting = useRef(false); // true from (re)connect until audio is actually playing
  const retryTimer = useRef(0);
  const lastProgress = useRef({ at: 0, time: 0 });

  const streamUrl = config?.streamUrl || FALLBACK_STREAM;

  // One audio element for the whole app.
  if (!audio.current && typeof Audio !== "undefined") {
    audio.current = new Audio();
    audio.current.preload = "none";
    audio.current.setAttribute("playsinline", "");
  }

  const setSessionState = (state: "playing" | "paused" | "none") => {
    try {
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = state;
    } catch {}
  };

  const start = useCallback(() => {
    const a = audio.current!;
    window.clearTimeout(retryTimer.current);
    wantPlay.current = true;
    setError("");
    setStatus("loading");
    lastProgress.current = { at: Date.now(), time: 0 };
    // A fresh URL each time so we join the live stream instead of replaying a stale buffer.
    // Swapping the source fires a "pause" event a moment later; that one is ours, not the phone's.
    connecting.current = true;
    a.src = `${streamUrl}${streamUrl.includes("?") ? "&" : "?"}t=${Date.now()}`;
    a.volume = volume;
    a.play().catch((e) => {
      if (e?.name === "NotAllowedError") {
        connecting.current = false;
        // The phone won't let us restart audio without a tap (common after the screen locks).
        // Keep wantPlay so we try again as soon as the app is back on screen.
        setStatus("interrupted");
        setSessionState("paused");
      }
    });
  }, [streamUrl, volume]);

  /** Reconnect after a drop, waiting longer each time (1 s, 2 s, 4 s … up to 30 s). */
  const scheduleRetry = useCallback(() => {
    if (!wantPlay.current) return;
    connecting.current = true;
    window.clearTimeout(retryTimer.current);
    const delay = Math.min(30_000, 1000 * 2 ** retries.current++);
    setStatus("loading");
    if (retries.current > 6) setError("Reconnecting to the stream…");
    retryTimer.current = window.setTimeout(() => wantPlay.current && start(), delay);
  }, [start]);

  const stop = useCallback(() => {
    const a = audio.current!;
    wantPlay.current = false;
    window.clearTimeout(retryTimer.current);
    stoppingByUs.current = true;
    a.pause();
    a.removeAttribute("src");
    a.load();
    stoppingByUs.current = false;
    setStatus("stopped");
    setError("");
    setSessionState("paused");
  }, []);

  const toggle = useCallback(() => {
    if (status === "playing" || status === "loading") stop();
    else {
      retries.current = 0;
      start();
    }
  }, [status, start, stop]);

  // Audio element events.
  useEffect(() => {
    const a = audio.current!;
    const onPlaying = () => {
      connecting.current = false;
      retries.current = 0;
      setError("");
      setStatus("playing");
      setSessionState("playing");
      lastProgress.current = { at: Date.now(), time: a.currentTime };
    };
    const onWaiting = () => wantPlay.current && setStatus("loading");
    const onFail = () => {
      connecting.current = true; // the "pause" that comes with a drop isn't the phone's doing
      scheduleRetry();
    };
    // Paused by the phone (screen lock on iPhone, a call, another app taking audio), not by our Stop button.
    const onPause = () => {
      if (stoppingByUs.current || !wantPlay.current || connecting.current || a.ended || a.error) return;
      setStatus("interrupted");
      setSessionState("paused");
    };
    a.addEventListener("playing", onPlaying);
    a.addEventListener("waiting", onWaiting);
    a.addEventListener("stalled", onWaiting);
    a.addEventListener("error", onFail);
    a.addEventListener("ended", onFail);
    a.addEventListener("pause", onPause);
    return () => {
      a.removeEventListener("playing", onPlaying);
      a.removeEventListener("waiting", onWaiting);
      a.removeEventListener("stalled", onWaiting);
      a.removeEventListener("error", onFail);
      a.removeEventListener("ended", onFail);
      a.removeEventListener("pause", onPause);
    };
  }, [scheduleRetry]);

  // Watchdog: a live stream can freeze without any error event (often after the phone sleeps
  // or switches networks). If audio hasn't moved for 20 s while we want it, reconnect.
  useEffect(() => {
    const id = window.setInterval(() => {
      const a = audio.current;
      if (!a || !wantPlay.current || status === "interrupted") return;
      if (a.currentTime !== lastProgress.current.time) {
        lastProgress.current = { at: Date.now(), time: a.currentTime };
      } else if (Date.now() - lastProgress.current.at > 20_000) {
        lastProgress.current = { at: Date.now(), time: a.currentTime };
        scheduleRetry();
      }
    }, 5000);
    return () => clearInterval(id);
  }, [status, scheduleRetry]);

  // Coming back: when the app returns to the screen or the network comes back, resume if the
  // listener was playing before the phone interrupted it.
  useEffect(() => {
    const resume = () => {
      if (!wantPlay.current) return;
      const a = audio.current!;
      if (document.visibilityState === "visible" && (a.paused || status === "interrupted")) {
        retries.current = 0;
        start();
      }
    };
    const onOnline = () => {
      if (wantPlay.current) {
        retries.current = 0;
        start();
      }
    };
    document.addEventListener("visibilitychange", resume);
    addEventListener("pageshow", resume);
    addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      removeEventListener("pageshow", resume);
      removeEventListener("online", onOnline);
    };
  }, [start, status]);

  const setVolume = (v: number) => {
    setVol(v);
    if (audio.current) audio.current.volume = v;
    try {
      localStorage.setItem("mw_volume", String(v));
    } catch {}
  };

  // Now playing: poll every 15 s while the page is visible.
  useEffect(() => {
    let timer = 0;
    const load = () => api<NowPlaying>("/api/now-playing").then(setNp).catch(() => {});
    const tick = () => {
      if (document.visibilityState === "visible") load();
    };
    load();
    timer = window.setInterval(tick, 15000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  // Lock screen / headphone controls.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const d = nowDisplay(np);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: d.isLive ? `LIVE: ${d.title}` : d.title,
      artist: d.isLive ? d.subtitle : np?.track?.artist || "Live African Rhumba",
      album: "Mawalking Radio",
      artwork: [
        ...(d.art.startsWith("http") ? [{ src: d.art, sizes: "512x512" }] : []),
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    });
    navigator.mediaSession.setActionHandler("play", () => start());
    navigator.mediaSession.setActionHandler("pause", () => stop());
    navigator.mediaSession.setActionHandler("stop", () => stop());
  }, [np?.track?.playId, np?.live.isLive, np?.live.streamer, np?.live.art, start, stop]);

  // Sleep timer.
  useEffect(() => {
    if (!sleepAt) return;
    const id = window.setInterval(() => {
      if (Date.now() >= sleepAt) {
        stop();
        setSleepAt(null);
      }
    }, 5000);
    return () => clearInterval(id);
  }, [sleepAt, stop]);

  return (
    <Ctx.Provider
      value={{
        status,
        error,
        np,
        volume,
        setVolume,
        toggle,
        stop,
        sleepAt,
        setSleep: (m) => setSleepAt(m ? Date.now() + m * 60_000 : null),
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export const usePlayer = () => useContext(Ctx);
