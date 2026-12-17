"use client";

import { usePathname } from "next/navigation";
import { ThemedBackground } from "./ThemedBackground";

/**
 * The calm stage: one fixed, static layer behind every page
 * (docs/redesign.md §4.2).
 *
 * It replaces four: ThemedBackground's pulsing glow, ParticleField (a canvas
 * on a rAF loop), FloatingObjects (seven Motion loops writing inline styles
 * every frame) and Bubbles (sixteen CSS loops). What's left is the theme's
 * gradient, a static glow and a pre-rendered star-dot texture — no canvas, no
 * JS loop, no animation — under the noise and vignette already on <body>.
 * Styles in app/styles/ambient.css.
 *
 * /experience draws its own full-screen scene, so the stage steps aside there.
 */
export function Ambient() {
  const pathname = usePathname();
  if (pathname === "/experience" || pathname?.startsWith("/experience/")) return null;

  return (
    <div className="ambient" aria-hidden="true">
      <ThemedBackground />
      <div className="ambient-layer ambient-stars" />
    </div>
  );
}
