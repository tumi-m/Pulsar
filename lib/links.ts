import type { PlatformLinks } from "./types";
import { boomplaySearchUrl } from "./utils";

/** A record on every service: a search for it, for whoever has no link of its own to give. */
export function searchLinks(artist: string, title: string): PlatformLinks {
  const q = `${artist} ${title}`;
  const enc = encodeURIComponent(q);
  return {
    spotify: `https://open.spotify.com/search/${enc}`,
    apple_music: `https://music.apple.com/search?term=${enc}`,
    tidal: `https://tidal.com/search?q=${enc}`,
    soundcloud: `https://soundcloud.com/search?q=${enc}`,
    youtube_music: `https://music.youtube.com/search?q=${enc}`,
    boomplay: boomplaySearchUrl(q),
  };
}
