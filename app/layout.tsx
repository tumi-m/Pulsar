import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";
/* One partial per surface, one owner each (docs/redesign.md §4.1). After
   globals.css so they can build on its tokens and components layer. */
import "./styles/sky.css";
import "./styles/controls.css";
import "./styles/grid.css";
import "./styles/tiles.css";
import "./styles/album.css";
import "./styles/player.css";
import "./styles/chrome.css";
import "./styles/dock.css";
import "./styles/search.css";
import "./styles/selector.css";
import { Navbar } from "@/components/Navbar";
import { TabBar } from "@/components/TabBar";
import { Ambient } from "@/components/Ambient";
import { MotionRoot } from "@/components/MotionRoot";
import { LazySidebar } from "@/components/LazySidebar";
import { PlayerProvider } from "@/components/player/PlayerProvider";
import { NowPlayingBar } from "@/components/player/NowPlayingBar";
import { SyncBridge } from "@/components/SyncBridge";
import { QuestEngine } from "@/components/quests/QuestEngine";
import { LazyCratePicker } from "@/components/LazyCratePicker";
import { LazyQuests } from "@/components/quests/LazyQuests";
import { LazyServices } from "@/components/connect/LazyServices";
import { LazySelector } from "@/components/selector/LazySelector";
import { LazyExportCenter } from "@/components/export/LazyExportCenter";
import { EARLY_SCRIPT } from "@/lib/early";
import { Main } from "@/components/Main";
import { PREPAINT_SCRIPT } from "@/lib/prepaint";
import { SOCIAL } from "@/lib/social";
import { SKY_SCRIPT } from "@/lib/theme";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ?? "https://pulsar-ten-sigma.vercel.app"
  ),
  title: "Pulsar: music discovery",
  description:
    "New releases, mixtapes, samples and thirty-second clips, adrift in one sky. Listen here, or take a crate to Spotify, Apple Music, YouTube Music or Tidal.",
  keywords: ["music discovery", "new music", "daily releases", "indie music", "electronic music"],
  manifest: "/manifest.json",
  openGraph: {
    title: "Pulsar: music discovery",
    description: "A sky full of records. Pick one out of the air.",
    type: "website",
    images: [SOCIAL],
  },
  // Its words and picture are the page's own openGraph ones.
  twitter: { card: "summary_large_image" },
};

/**
 * `viewport-fit: cover` lets the page use the full screen on notched phones and
 * — crucially — makes `env(safe-area-inset-*)` resolve to real values. Without
 * it those insets are always 0, so the safe-area padding on the bottom-fixed
 * elements (player bar, dock, sheets) would silently do nothing.
 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0c0a1d",
};

/**
 * One family, three voices. Archivo carries a width axis, so the same file is
 * light, wide lettering names are set in (`font-wide`), the body text, and the
 * condensed lettering squeezed onto a cassette label (`font-narrow`).
 * Counters and times are the same face with figures of one width (`font-mono`).
 * Self-hosted via next/font; Tailwind maps `font-display/body/mono` to it.
 */
const fontBody = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-body",
  display: "swap",
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${fontBody.variable}`}
      // The pre-paint script below writes --cols and the grid's data-*
      // attributes on <html> before hydration; they are the client's to own.
      suppressHydrationWarning
    >
      <head>
        {/* First in <head>: the grid's columns and grouping from the viewport
            and the stored pinch zoom, before anything paints (lib/prepaint.ts). */}
        <script dangerouslySetInnerHTML={{ __html: PREPAINT_SCRIPT }} />
        {/* The chosen sky (html[data-sky]), so nobody sees a flash of the wrong one. */}
        <script dangerouslySetInnerHTML={{ __html: SKY_SCRIPT }} />
        {/* A press before React is up is kept until it is. */}
        <script dangerouslySetInnerHTML={{ __html: EARLY_SCRIPT }} />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      </head>
      <body className="noise-overlay bg-deck min-h-screen">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-flight focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-black"
        >
          Skip to content
        </a>
        {/* The sky every page hangs in; nothing on /experience, which has its own. */}
        <Ambient />

        <PlayerProvider>
          {/* Reduced-motion backstop (MotionConfig) and the busy flags */}
          <MotionRoot>
            {/* Navigation */}
            <Navbar />

            {/* Left hub — crates, format, theme, taste */}
            <LazySidebar />

            {/* Page content */}
            <Main>{children}</Main>

            {/* Persistent now-playing transport, and on a phone the tabs it stands on */}
            <NowPlayingBar />
            <TabBar />

            {/* Cross-device collection sync (inert unless signed in) */}
            <SyncBridge />

            {/* Quest progress from what the listener does, on every route */}
            <QuestEngine />

            {/* The quests panel, and "step done" wherever you are */}
            <LazyQuests />

            {/* The person behind the counter, on every page */}
            <LazySelector />

            {/* "Add to which crate?", for every crate key on every page */}
            <LazyCratePicker />

            {/* Connect a streaming service, and hear whole songs */}
            <LazyServices />

            {/* Playlist exports, and short messages, on every page */}
            <LazyExportCenter />
          </MotionRoot>
        </PlayerProvider>
      </body>
    </html>
  );
}
