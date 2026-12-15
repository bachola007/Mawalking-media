import type { NowPlaying } from "./api";

const LOGO = "/icons/logo-256.png";
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export interface Display {
  isLive: boolean;
  /** Big line: the streamer's name when live, otherwise the song title. */
  title: string;
  /** Second line: what the DJ is playing when live, otherwise the artist. */
  subtitle: string;
  art: string;
  /** e.g. "On air since 9:05 PM" while live. */
  since: string;
}

/**
 * What to show for "now playing". When a DJ is broadcasting live, their name and
 * artwork take over from the playlist. The song info a DJ's software sends (if any)
 * becomes the second line.
 */
export function nowDisplay(np: NowPlaying | null): Display {
  const t = np?.track;
  if (np?.live.isLive) {
    const song = t ? [t.title, t.artist].filter(Boolean).join(" – ") : "";
    const streamer = np.live.streamer || "Live broadcast";
    return {
      isLive: true,
      title: streamer,
      // Some DJ software sends the DJ's own name as the "song"; don't repeat it.
      subtitle: song && song.toLowerCase() !== streamer.toLowerCase() ? song : "Live on Mawalking Radio",
      art: np.live.art || t?.art || LOGO,
      since: np.live.since ? `On air since ${timeFmt.format(np.live.since)}` : "",
    };
  }
  return {
    isLive: false,
    title: t?.title || "Mawalking Radio",
    subtitle: t?.artist || "Congolese Rhumba, Soukous, Ndombolo",
    art: t?.art || LOGO,
    since: "",
  };
}
