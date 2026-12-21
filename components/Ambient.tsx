"use client";

import { usePathname } from "next/navigation";
import { ThemedBackground } from "./ThemedBackground";

/**
 * The stage: one fixed, flat layer behind every page, in the tone that belongs
 * to the chosen finish. Nothing on it and nothing moving: the colour on the
 * page comes from the housing above and the sleeves below. (It used to be a
 * glow, a particle field, floating silhouettes and bubbles.)
 *
 * /experience draws its own full-screen scene, so the stage steps aside there.
 */
export function Ambient() {
  const pathname = usePathname();
  if (pathname === "/experience" || pathname?.startsWith("/experience/")) return null;

  return (
    <div className="ambient" aria-hidden="true">
      <ThemedBackground />
    </div>
  );
}
