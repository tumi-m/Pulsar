"use client";

import { usePathname } from "next/navigation";

/**
 * The sky behind every page (app/styles/sky.css): dusk overhead, night below,
 * a nebula drifting through it and stars. Three painted layers and no script:
 * the drift is a CSS transform on the compositor, held still while the page
 * scrolls, while a panel is open and while the tab is hidden.
 *
 * /experience draws its own full-screen scene, so the sky steps aside there.
 */
export function Ambient() {
  const pathname = usePathname();
  if (pathname === "/experience" || pathname?.startsWith("/experience/")) return null;

  return (
    <div className="sky" aria-hidden="true">
      <div className="sky-cloud sky-cloud-a" />
      <div className="sky-cloud sky-cloud-b" />
      <div className="sky-stars" />
    </div>
  );
}
