import type { Metadata, Viewport } from "next";
import { Archivo, Chivo_Mono } from "next/font/google";
import "./globals.css";
/* One partial per surface, one owner each (docs/redesign.md §4.1). After
   globals.css so they can build on its tokens and components layer. */
import "./styles/finish.css";
import "./styles/ambient.css";
import "./styles/grid.css";
import "./styles/tiles.css";
import "./styles/album.css";
import "./styles/player.css";
import "./styles/chrome.css";
import "./styles/dock.css";
import "./styles/search.css";
import { Navbar } from "@/components/Navbar";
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
import { LazyExportCenter } from "@/components/export/LazyExportCenter";
import { PREPAINT_SCRIPT } from "@/lib/prepaint";
import { FINISH_SCRIPT } from "@/lib/theme";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ?? "https://pulsar-ten-sigma.vercel.app"
  ),
  title: "PULSAR — Daily Music Discovery",
  description:
    "The best new music — every day. Curated by AI across genres. One-click access to Spotify, Apple Music, Tidal, SoundCloud, and YouTube Music.",
  keywords: ["music discovery", "new music", "daily releases", "indie music", "electronic music"],
  manifest: "/manifest.json",
  openGraph: {
    title: "PULSAR — Daily Music Discovery",
    description: "The best new music — every day.",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "PULSAR — Daily Music Discovery",
    description: "The best new music — every day.",
  },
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
  themeColor: "#0a0c14",
};

/**
 * One family, three voices. Archivo carries a width axis, so the same file is
 * the expanded lettering printed on the housing (`font-wide`), the body text,
 * and the condensed lettering squeezed onto a cassette label (`font-narrow`).
 * Chivo Mono, from the same foundry, is the LCD: counters and times only.
 * Self-hosted via next/font; Tailwind maps `font-display/body/mono` to these.
 */
const fontBody = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-body",
  display: "swap",
});
const fontMono = Chivo_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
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
      className={`dark ${fontBody.variable} ${fontMono.variable}`}
      // The pre-paint script below writes --cols and the grid's data-*
      // attributes on <html> before hydration; they are the client's to own.
      suppressHydrationWarning
    >
      <head>
        {/* First in <head>: the grid's columns and grouping from the viewport
            and the stored pinch zoom, before anything paints (lib/prepaint.ts). */}
        <script dangerouslySetInnerHTML={{ __html: PREPAINT_SCRIPT }} />
        {/* The machine's finish (html[data-finish]), so a Sports owner never
            sees a flash of TPS-L2 blue. */}
        <script dangerouslySetInnerHTML={{ __html: FINISH_SCRIPT }} />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/icon.svg" />
      </head>
      <body className="noise-overlay bg-deck min-h-screen">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-flight focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-xs focus:font-bold focus:text-black"
        >
          Skip to content
        </a>
        {/* The calm stage: the theme's gradient, a static glow and star dots.
            Static, no canvas, no loop; nothing on /experience. */}
        <Ambient />

        <PlayerProvider>
          {/* Reduced-motion backstop (MotionConfig) and the busy flags */}
          <MotionRoot>
            {/* Navigation */}
            <Navbar />

            {/* Left hub — crates, format, theme, taste */}
            <LazySidebar />

            {/* Page content */}
            <main id="main" className="relative z-content">
              {children}
            </main>

            {/* Persistent now-playing transport */}
            <NowPlayingBar />

            {/* Cross-device collection sync (inert unless signed in) */}
            <SyncBridge />

            {/* Quest progress from what the listener does, on every route */}
            <QuestEngine />

            {/* The quests panel, and "step done" wherever you are */}
            <LazyQuests />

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
