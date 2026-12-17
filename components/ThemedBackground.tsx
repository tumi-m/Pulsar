"use client";

import { useTheme } from "@/lib/useTheme";

/**
 * The theme's wash and a static glow: the bottom two layers of <Ambient/>,
 * which positions them (app/styles/ambient.css). Reads the active theme and
 * updates live when it changes (from the sidebar or the onboarding quiz).
 *
 * Static on purpose. The glow used to breathe (`animate-pulse-glow`, a
 * full-viewport opacity and scale loop) and the wash cross-faded over 700 ms;
 * both repainted the whole screen behind content nobody was looking at.
 */
export function ThemedBackground() {
  const theme = useTheme();

  return (
    <>
      <div className="ambient-layer ambient-wash" style={{ background: theme.bg }} />
      <div className="ambient-layer ambient-glow" />
    </>
  );
}
