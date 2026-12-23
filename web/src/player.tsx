import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type NowPlaying } from "./api";
import { useApp } from "./app-state";
import { nowDisplay } from "./display";
import { playLog } from "./playlog";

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

/** iPhone, iPod or iPad (iPads report themselves as a Mac with a touch screen). */
const IS_IOS =
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

/** Safari on iPhone/iPad plays HLS (.m3u8) natively. */
const CAN_PLAY_HLS =
  IS_IOS && typeof document !== "undefined" && !!document.createElement("audio").canPlayType("application/vnd.apple.mpegurl");

/** Tell iOS this is a music player, so it treats our audio like a music app's instead of
 *  "ambient" sound that gets muted or suspended. Supported on iOS 16.4+, ignored elsewhere. */
function declarePlayback() {
  try {
    const session = (navigator as any).audioSession;
    if (session && session.type !== "playback") session.type = "playback";
  } catch {}
}

/** After the phone pauses us (a call, Siri, an alarm), try to pick up again at these delays. */
const RESUME_DELAYS = [1500, 4000, 10_000, 30_000];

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
  const resumeTimers = useRef<number[]>([]);
  const pausedByPhoneAt = useRef(0);
  const outputChangedAt = useRef(0); // headphones/Bluetooth unplugged or switched
  const statusRef = useRef<Status>("stopped");
  statusRef.current = status;

  // On iPhone/iPad, prefer the HLS stream when one is set up: Safari plays it with Apple's own
  // player, which rides out network drops and locked-screen time far better than a plain stream.
  const hlsUrl = config?.hlsUrl || "";
  const useHls = !!hlsUrl && CAN_PLAY_HLS;
  const streamUrl = useHls ? hlsUrl : config?.streamUrl || FALLBACK_STREAM;

  // One audio element for the whole app.
  if (!audio.current && typeof Audio !== "undefined") {
    audio.current = new Audio();
    audio.current.preload = "none";
    audio.current.setAttribute("playsinline", "");
    audio.current.setAttribute("x-webkit-airplay", "allow");
    // Keep the element in the page (hidden). iOS is more willing to keep playing a media element
    // that belongs to the page than a detached "new Audio()" when the screen locks.
    audio.current.hidden = true;
    if (typeof document !== "undefined") document.body.appendChild(audio.current);
    declarePlayback();
  }

  const setSessionState = (state: "playing" | "paused" | "none") => {
    try {
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = state;
    } catch {}
  };

  const clearResumeTimers = () => {
    resumeTimers.current.forEach((t) => window.clearTimeout(t));
    resumeTimers.current = [];
  };

  const start = useCallback(() => {
    const a = audio.current!;
    window.clearTimeout(retryTimer.current);
    clearResumeTimers();
    declarePlayback();
    wantPlay.current = true;
    playLog(`connect (${useHls ? "HLS" : "stream"}, session=${(navigator as any).audioSession?.type ?? "n/a"})`);
    setError("");
    setStatus("loading");
    lastProgress.current = { at: Date.now(), time: 0 };
    // A fresh URL each time so we join the live stream instead of replaying a stale buffer.
    // Swapping the source fires a "pause" event a moment later; that one is ours, not the phone's.
    connecting.current = true;
    // (HLS always starts at the live edge on its own, so it keeps its plain address.)
    a.src = useHls ? streamUrl : `${streamUrl}${streamUrl.includes("?") ? "&" : "?"}t=${Date.now()}`;
    a.volume = volume;
    a.play().catch((e) => {
      playLog(`play refused: ${e?.name || e}`);
      if (e?.name === "NotAllowedError") {
        connecting.current = false;
        // The phone won't let us restart audio without a tap (common after the screen locks).
        // Keep wantPlay so we try again as soon as the app is back on screen.
        setStatus("interrupted");
        setSessionState("paused");
      }
    });
  }, [streamUrl, useHls, volume]);

  /** Pick up again on the same stream after the phone paused us. Calling play() on the element
   *  we already have is what iOS is most likely to allow while the app is in the background;
   *  swapping in a new address is what it usually refuses. */
  const softResume = useCallback(() => {
    const a = audio.current!;
    if (!wantPlay.current || !a.paused) return;
    if (!a.currentSrc) return start();
    declarePlayback();
    playLog("auto-resume try");
    a.play().then(
      () => {
        playLog("auto-resume ok");
        clearResumeTimers();
        // If the break was long, the buffered audio is stale; rejoin the live stream.
        if (Date.now() - pausedByPhoneAt.current > 60_000 && document.visibilityState === "visible") start();
      },
      (e) => {
        playLog(`auto-resume refused: ${e?.name || e}`);
        if (e?.name !== "NotAllowedError") start(); // the old connection is gone: reconnect
        // NotAllowedError: iOS wants a tap. The next timer, the lock-screen Play button or
        // coming back to the app will try again.
      },
    );
  }, [start]);

  /** Reconnect after a drop, waiting longer each time (1 s, 2 s, 4 s … up to 30 s). */
  const scheduleRetry = useCallback(() => {
    if (!wantPlay.current) return;
    connecting.current = true;
    window.clearTimeout(retryTimer.current);
    const delay = Math.min(30_000, 1000 * 2 ** retries.current++);
    playLog(`reconnect in ${Math.round(delay / 1000)}s`);
    setStatus("loading");
    if (retries.current > 6) setError("Reconnecting to the stream…");
    // Keep the lock-screen player showing "playing" while we reconnect, so its controls stay alive.
    setSessionState("playing");
    retryTimer.current = window.setTimeout(() => wantPlay.current && start(), delay);
  }, [start]);

  const stop = useCallback(() => {
    const a = audio.current!;
    playLog("stop (listener)");
    wantPlay.current = false;
    window.clearTimeout(retryTimer.current);
    clearResumeTimers();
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
      playLog("playing");
      clearResumeTimers();
      connecting.current = false;
      retries.current = 0;
      setError("");
      setStatus("playing");
      setSessionState("playing");
      lastProgress.current = { at: Date.now(), time: a.currentTime };
    };
    const onWaiting = (ev: Event) => {
      playLog(ev.type);
      if (wantPlay.current) setStatus("loading");
    };
    const onFail = (ev: Event) => {
      playLog(ev.type === "error" ? `error (code ${a.error?.code ?? "?"})` : ev.type);
      connecting.current = true; // the "pause" that comes with a drop isn't the phone's doing
      scheduleRetry();
    };
    // Paused by the phone (screen lock on iPhone, a call, another app taking audio), not by our Stop button.
    const onPause = () => {
      if (stoppingByUs.current || !wantPlay.current || connecting.current || a.ended || a.error) return;
      playLog("paused by phone");
      setStatus("interrupted");
      setSessionState("paused");
      pausedByPhoneAt.current = Date.now();
      clearResumeTimers();
      // Headphones or Bluetooth just disconnected: iOS paused on purpose so the music doesn't
      // jump to the speaker. Don't fight that; wait for the listener to press Play.
      if (Date.now() - outputChangedAt.current < 3000) return playLog("audio output changed: waiting for Play");
      resumeTimers.current = RESUME_DELAYS.map((d) => window.setTimeout(softResume, d));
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
  }, [scheduleRetry, softResume]);

  // Notice when the audio output changes (headphones unplugged, Bluetooth off), best effort.
  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return;
    const onChange = () => {
      playLog("audio device change");
      outputChangedAt.current = Date.now();
      clearResumeTimers();
    };
    md.addEventListener("devicechange", onChange);
    return () => md.removeEventListener("devicechange", onChange);
  }, []);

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
        playLog("frozen 20s");
        scheduleRetry();
      }
    }, 5000);
    return () => clearInterval(id);
  }, [status, scheduleRetry]);

  // Coming back: when the app returns to the screen or the network comes back, resume if the
  // listener was playing before the phone interrupted it.
  useEffect(() => {
    const resume = (ev: Event) => {
      if (ev.type === "visibilitychange") playLog(`app ${document.visibilityState === "visible" ? "on screen" : "off screen / locked"}`);
      if (!wantPlay.current) return;
      const a = audio.current!;
      if (document.visibilityState === "visible" && (a.paused || statusRef.current === "interrupted")) {
        retries.current = 0;
        start();
      }
    };
    // Network back: reconnect right away instead of waiting for the next backoff step.
    // (Skip it if audio is still playing fine, e.g. a quick Wi-Fi to cellular switch.)
    const onOffline = () => playLog("network lost");
    const onOnline = () => {
      playLog("network back");
      if (!wantPlay.current) return;
      const a = audio.current!;
      if (a.paused || statusRef.current !== "playing") {
        retries.current = 0;
        start();
      }
    };
    document.addEventListener("visibilitychange", resume);
    addEventListener("pageshow", resume);
    addEventListener("online", onOnline);
    addEventListener("offline", onOffline);
    return () => {
      removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", resume);
      removeEventListener("pageshow", resume);
      removeEventListener("online", onOnline);
    };
  }, [start]);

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
    // The lock-screen Play button counts as a tap, so it can always restart audio after a call.
    navigator.mediaSession.setActionHandler("play", () => {
      playLog("lock-screen Play");
      retries.current = 0;
      start();
    });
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
