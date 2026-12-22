import type { Release } from "@/lib/types";

export interface PlatformDef {
  key: keyof Pick<
    Release,
    "spotify" | "apple_music" | "tidal" | "soundcloud" | "youtube_music" | "boomplay"
  >;
  label: string;
  hint: string;
  color: string;
  Icon: () => React.ReactElement;
}

export const PLATFORMS: PlatformDef[] = [
  {
    key: "spotify",
    label: "Spotify",
    hint: "Play on Spotify",
    color: "#1DB954",
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
        <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
      </svg>
    ),
  },
  {
    key: "apple_music",
    label: "Apple Music",
    hint: "Open in Apple Music",
    color: "#FC3C44",
    Icon: () => (
      <svg viewBox="0 0 24 24" className="h-5 w-5">
        <rect x="1" y="1" width="22" height="22" rx="5.6" fill="currentColor" />
        <g fill="#fff">
          <path d="M9.1 7.6v8.2h1.5V9.9l5.4-1.15v5.4h1.5V5.9z" />
          <ellipse cx="8.5" cy="16" rx="2.15" ry="1.75" transform="rotate(-14 8.5 16)" />
          <ellipse cx="15.4" cy="14.4" rx="2.15" ry="1.75" transform="rotate(-14 15.4 14.4)" />
        </g>
      </svg>
    ),
  },
  {
    key: "tidal",
    label: "Tidal",
    hint: "Hi-fi on Tidal",
    color: "#33FFEE",
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
        <path d="M12.012 3.992L8.008 7.996 4.004 3.992 0 7.996l4.004 4.004 4.004-4.004 4.004 4.004 4.004-4.004-4.004-4.004zm4.004 12.011l4.004-4.003L24.023 16l-4.003 4.004L16.016 16zM12.012 12.008l-4.004 4.004 4.004 4.004 4.004-4.004-4.004-4.004z" />
      </svg>
    ),
  },
  {
    key: "soundcloud",
    label: "SoundCloud",
    hint: "Stream on SoundCloud",
    color: "#FF5500",
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
        <path d="M1.175 12.225c-.016 0-.018.008-.02.025l-.319 2.21.319 2.222c.002.016.005.024.02.024.014 0 .018-.008.02-.024l.363-2.222-.363-2.21c-.002-.016-.006-.025-.02-.025zm1.192-.614c-.02 0-.025.01-.028.03l-.274 2.819.274 2.717c.003.02.008.03.028.03s.025-.01.028-.03l.311-2.717-.311-2.82c-.003-.019-.008-.028-.028-.028zm1.202-.24c-.025 0-.03.015-.033.038l-.228 3.062.228 2.938c.003.023.008.038.033.038s.03-.015.033-.038l.259-2.938-.259-3.062c-.003-.023-.008-.038-.033-.038zm3.978.85c-.14 0-.25.112-.25.25v5.338c0 .138.11.25.25.25h11.5a2.5 2.5 0 000-5 2.47 2.47 0 00-.712.105A4.5 4.5 0 007.547 12.22zm-1.386-.082c-.03 0-.038.02-.04.048l-.185 2.857.185 2.876c.002.027.01.047.04.047.028 0 .036-.02.038-.047l.21-2.876-.21-2.857c-.002-.027-.01-.048-.038-.048z" />
      </svg>
    ),
  },
  {
    key: "youtube_music",
    label: "YouTube Music",
    hint: "Watch on YouTube Music",
    color: "#FF0000",
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
        <path d="M12 0C5.376 0 0 5.376 0 12s5.376 12 12 12 12-5.376 12-12S18.624 0 12 0zm0 19.104c-3.924 0-7.104-3.18-7.104-7.104S8.076 4.896 12 4.896s7.104 3.18 7.104 7.104-3.18 7.104-7.104 7.104zm0-13.332c-3.432 0-6.228 2.796-6.228 6.228S8.568 18.228 12 18.228s6.228-2.796 6.228-6.228S15.432 5.772 12 5.772zM9.684 15.54V8.46L15.816 12l-6.132 3.54z" />
      </svg>
    ),
  },
  {
    key: "boomplay",
    label: "Boomplay",
    hint: "Find on Boomplay",
    // Africa's largest streaming service — roughly 95M monthly active users,
    // an order of magnitude more reach than Tidal, and where much of Pulsar's
    // amapiano, gqom, kwaito and SA gospel catalogue actually lives.
    color: "#2F6BFF",
    // A plain lettermark, NOT a reproduction of Boomplay's logo. This session
    // could not reach boomplay.com to obtain the official asset, and drawing an
    // approximation from memory would ship a subtly wrong version of someone
    // else's trademark. Swap in the real SVG when you can fetch it.
    Icon: () => (
      <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" aria-hidden="true">
        <circle cx="12" cy="12" r="10.25" stroke="currentColor" strokeWidth="1.6" />
        <path
          d="M9.1 7.3h3.5a2.35 2.35 0 0 1 0 4.7H9.1V7.3Zm0 4.7h3.9a2.35 2.35 0 0 1 0 4.7H9.1V12Z"
          fill="currentColor"
        />
      </svg>
    ),
  },
];
