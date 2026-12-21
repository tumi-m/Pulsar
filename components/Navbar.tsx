"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AudioLines, Menu, Sparkles } from "lucide-react";
import { CrateIcon } from "./CrateIcon";
import { request } from "@/lib/events";
import { useCrateCount } from "@/lib/useCrateCount";
import { QuestTracker } from "./quests/QuestTracker";

/** Scroll-down travel that hides the bar below lg, and scroll-up that shows it. */
const HIDE_AFTER = 48;
const SHOW_AFTER = 24;
const MIN_Y = 90;

/**
 * The top edge of the housing (app/styles/finish.css, chrome.css): the same
 * paint as the faceplate below it on the home page, closed by a strip of
 * aluminium trim once that has scrolled away (and always on other routes).
 *
 * From lg up it never moves. Below lg it is the one thing that answers a
 * scroll: it slides away going down and comes back going up, with enough
 * hysteresis that a thumb settling doesn't flick it.
 */
export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const count = useCrateCount();
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const wide = window.matchMedia?.("(min-width: 1024px)");
    let last = window.scrollY;
    /** Where the current run in one direction started. */
    let from = last;
    let down = false;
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
  const open = (fire: () => void) => {
    fire();
    if (pathname !== "/") router.push("/");
  };

  return (
    <nav
      aria-label="Main"
      // Off-screen keys must not be reachable by Tab.
      inert={hidden}
      className={`site-nav housing fixed inset-x-0 top-0 z-chrome h-14 ${hidden ? "-translate-y-[72px]" : ""}`}
    >
      <div className="mx-auto flex h-full max-w-screen-2xl items-center gap-2 px-3 md:px-6 lg:px-8">
        <button
          type="button"
          onClick={() => request("pulsar-toggle-sidebar")}
          aria-label="Open menu"
          className="alu-key press-key flex h-10 w-10 flex-shrink-0 items-center justify-center"
        >
          <Menu size={18} strokeWidth={2.4} aria-hidden />
        </button>
        <Link href="/" className="font-wide px-1.5 max-[389px]:px-0.5 text-[25px] font-extrabold leading-none tracking-[-0.03em] md:text-[28px]">
          Pulsar
        </Link>

        <div className="ml-auto flex items-center gap-2">
          <QuestTracker />
          <button
            type="button"
            onClick={() => (pathname === "/samples" ? window.scrollTo({ top: 0 }) : open(() => request("pulsar-open-samples")))}
            aria-label="Samples: songs built from other records"
            className="alu-key press-key flex h-10 min-w-10 items-center justify-center gap-2 px-3 sm:px-3.5"
          >
            <AudioLines size={16} strokeWidth={2.4} aria-hidden />
            <span className="key-legend hidden sm:inline">Samples</span>
          </button>
          {/* data-crate-target is where flyToCrate() lands a saved record. A
              data attribute, so the animation never imports this component.
              Below lg the crate key is in the search dock, under the thumb. */}
          <button
            type="button"
            onClick={() => open(() => request("pulsar-open-crate", "playlist"))}
            aria-label={`Your crate, ${count} ${count === 1 ? "record" : "records"}`}
            data-crate-target=""
            className="alu-key press-key hidden h-10 items-center gap-2 px-3.5 lg:flex"
          >
            <CrateIcon size={16} filled className="text-[#8a5520]" />
            <span className="key-legend">Crate</span>
            {count > 0 && <span className="font-mono text-[13px] font-bold tabular-nums">{count}</span>}
          </button>
          <button
            type="button"
            onClick={() => open(() => request("pulsar-ai-activate"))}
            aria-label="Selector: pick music by chat or visual survey"
            className="play-key press-key flex h-10 items-center gap-2 px-3.5"
          >
            <Sparkles size={15} strokeWidth={2.4} aria-hidden className="max-[389px]:hidden" />
            <span className="key-legend">Selector</span>
          </button>
        </div>
      </div>
      <div className="site-nav-trim housing-trim" aria-hidden />
    </nav>
  );
}
