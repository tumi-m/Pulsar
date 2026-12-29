"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CassetteTape, AudioLines, GalleryVerticalEnd, Menu, Orbit, Sparkles } from "lucide-react";
import { CrateIcon } from "./CrateIcon";
import { answered } from "@/lib/early";
import { request } from "@/lib/events";
import { useAtHome } from "@/lib/useAtHome";
import { useCrateCount } from "@/lib/useCrateCount";
import { QuestTracker } from "./quests/QuestTracker";

/** Scroll-down travel that hides the bar below lg, and scroll-up that shows it. */
const HIDE_AFTER = 48;
const SHOW_AFTER = 24;
const MIN_Y = 90;

/**
 * The top of the sky: the name, and the few places to go (app/styles/
 * chrome.css). It has no plate of its own; once the hero has gone, what scrolls
 * under it goes into the night first.
 *
 * From lg up it never moves. Below lg it is the one thing that answers a
 * scroll: it slides away going down and comes back going up, with enough
 * hysteresis that a thumb settling doesn't flick it.
 */
export function Navbar() {
  const pathname = usePathname();
  const count = useCrateCount();
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const wide = window.matchMedia?.("(min-width: 1024px)");
    let last = window.scrollY;
    /** Where the current run in one direction started. */
    let from = last;
    let down = false;
    // Reloaded over a search: as it was, or it covers the line saying what was found.
    if (!wide?.matches && last > MIN_Y && new URLSearchParams(window.location.search).has("q")) setHidden(true);
    const onScroll = () => {
      const y = window.scrollY;
      if (wide?.matches || document.documentElement.hasAttribute("data-scroll-locked")) {
        last = from = y;
        if (wide?.matches) setHidden(false);
        return;
      }
      if (y !== last && y > last !== down) {
        down = y > last;
        from = last;
      }
      last = y;
      if (y <= MIN_Y) setHidden(false);
      else if (down && y - from > HIDE_AFTER) setHidden(true);
      else if (!down && from - y > SHOW_AFTER) setHidden(false);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  /* The panels these keys open live on the home page. request() keeps a press
     until its panel is listening (lib/events), so from any other route the key
     goes home and the panel opens when it gets there. */
  const open = useAtHome();

  return (
    <nav
      aria-label="Main"
      // Off-screen keys must not be reachable by Tab.
      inert={hidden}
      onClickCapture={answered}
      className={`site-nav fixed inset-x-0 top-0 z-chrome h-14 ${hidden ? "-translate-y-[88px]" : ""}`}
    >
      <div className="mx-auto flex h-full max-w-[1720px] items-center gap-2 px-3 md:px-5 lg:px-7">
        <button
          type="button"
          onClick={() => request("pulsar-toggle-sidebar")}
          aria-label="Open menu"
          className="alu-key press-key flex h-10 w-10 flex-shrink-0 items-center justify-center"
        >
          <Menu size={18} strokeWidth={1.9} aria-hidden />
        </button>
        <Link href="/" className="wordmark reach px-2">
          Pulsar
        </Link>

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <QuestTracker />
          <Link
            href="/clips"
            aria-label="Clips: records, a few seconds at a time"
            aria-current={pathname === "/clips" ? "page" : undefined}
            className="alu-key press-key hidden h-10 items-center justify-center gap-2 px-4 lg:flex"
          >
            <GalleryVerticalEnd size={16} strokeWidth={1.9} aria-hidden />
            <span className="key-legend">Clips</span>
          </Link>
          <Link
            href="/listen"
            aria-current={pathname === "/listen" ? "page" : undefined}
            className="alu-key press-key hidden h-10 items-center justify-center gap-2 px-4 xl:flex"
          >
            <Orbit size={16} strokeWidth={1.9} aria-hidden />
            <span className="key-legend">Listen</span>
          </Link>
          <Link
            href="/mixtapes"
            aria-current={pathname.startsWith("/mixtapes") ? "page" : undefined}
            className="alu-key press-key hidden h-10 items-center justify-center gap-2 px-4 lg:flex"
          >
            <CassetteTape size={16} strokeWidth={1.9} aria-hidden />
            <span className="key-legend">Mixtapes</span>
          </Link>
          <button
            type="button"
            onClick={() => (pathname === "/samples" ? window.scrollTo({ top: 0 }) : open(() => request("pulsar-open-samples")))}
            aria-label="Samples: songs built from other records"
            className="alu-key press-key hidden h-10 items-center justify-center gap-2 px-4 sm:flex"
          >
            <AudioLines size={16} strokeWidth={1.9} aria-hidden />
            <span className="key-legend">Samples</span>
          </button>
          {/* data-crate-target is where flyToCrate() lands a saved record. A
              data attribute, so the animation never imports this component.
              Below lg the crate, Clips and Home are tabs (TabBar), under the thumb. */}
          <button
            type="button"
            onClick={() => open(() => request("pulsar-open-crate", "playlist"))}
            aria-label={`Your crate, ${count} ${count === 1 ? "record" : "records"}`}
            data-crate-target=""
            className="alu-key press-key hidden h-10 items-center gap-2 px-4 lg:flex"
          >
            <CrateIcon size={16} filled={count > 0} className={count > 0 ? "text-peach" : ""} />
            <span className="key-legend">Crate</span>
            {count > 0 && <span className="font-mono text-[13px] tabular-nums text-peach">{count}</span>}
          </button>
          <button
            type="button"
            onClick={() => request("pulsar-ai-activate")}
            aria-label="Selector: pick music by talking, a picture or the survey"
            className="play-key press-key flex h-10 items-center gap-2 px-4"
          >
            <Sparkles size={15} strokeWidth={2} aria-hidden />
            <span className="key-legend">Selector</span>
          </button>
        </div>
      </div>
    </nav>
  );
}
