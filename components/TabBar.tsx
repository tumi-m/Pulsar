"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { GalleryVerticalEnd, House, Orbit, Search } from "lucide-react";
import { CrateIcon } from "./CrateIcon";
import { answered } from "@/lib/early";
import { request } from "@/lib/events";
import { useAtHome } from "@/lib/useAtHome";
import { useCrateCount } from "@/lib/useCrateCount";

/** Pages that are a screen of their own. */
const ALONE = ["/clips", "/experience", "/admin"];

/**
 * Below lg: where you can go, at the foot of the page, each with its name. It
 * has no plate, like the top of the page: what scrolls behind it goes into the
 * night first (app/styles/chrome.css). The player stands on it. Under a panel
 * it steps out (globals.css, --tabs-h).
 */
export function TabBar() {
  const pathname = usePathname();
  const crate = useCrateCount();
  const open = useAtHome();
  if (ALONE.some((p) => pathname.startsWith(p))) return null;
  return (
    <nav aria-label="Tabs" className="tab-bar" onClickCapture={answered}>
      <Link href="/" className="tab" aria-current={pathname === "/" ? "page" : undefined} onClick={() => pathname === "/" && window.scrollTo({ top: 0, behavior: "smooth" })}>
        <House aria-hidden />
        Home
      </Link>
      <Link href="/clips" className="tab">
        <GalleryVerticalEnd aria-hidden />
        Clips
      </Link>
      <button type="button" className="tab" onClick={() => open(() => request("pulsar-open-search", "field"))}>
        <Search aria-hidden />
        Search
      </button>
      <Link href="/listen" className="tab" aria-current={pathname === "/listen" ? "page" : undefined}>
        <Orbit aria-hidden />
        Listen
      </Link>
      <button type="button" className="tab" data-crate-target="2" onClick={() => open(() => request("pulsar-open-crate", "playlist"))} aria-label={`Your crate, ${crate} ${crate === 1 ? "record" : "records"}`}>
        <span className="relative">
          <CrateIcon size={22} filled={crate > 0} />
          {crate > 0 && <span className="tab-count">{crate}</span>}
        </span>
        Crate
      </button>
    </nav>
  );
}
