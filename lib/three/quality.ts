/** How much the crate page asks of the machine it is on. */

/** With the finish (bloom, vignette, grain), or straight to the screen. */
export type Tier = "full" | "lite";

/** A first guess, from the little a browser will say. If it is wrong, slow frames put it right (Crate3D). */
export function firstTier(on: { cores?: number; memory?: number; phone: boolean }): Tier {
  const cores = on.cores ?? 4;
  // Bloom wants fill rate a budget phone hasn't got. Safari says 4 cores for
  // most iPhones, so 4 has to pass.
  if (on.phone) return cores < 4 || (on.memory !== undefined && on.memory < 4) ? "lite" : "full";
  return cores <= 2 ? "lite" : "full";
}

/** Pixels per pixel. Past this the finish costs more than it shows. */
export function dprCap(tier: Tier, device: number): number {
  return Math.min(device > 0 ? device : 1, tier === "full" ? 1.75 : 1.5);
}

/**
 * What to give up next when it can't keep up: density first, then the finish,
 * then more density. Null when there is nothing left to give.
 */
export function slower(now: { tier: Tier; dpr: number }): { tier: Tier; dpr: number } | null {
  if (now.dpr > 1) return { tier: now.tier, dpr: 1 };
  if (now.tier === "full") return { tier: "lite", dpr: 1 };
  if (now.dpr > 0.7) return { tier: "lite", dpr: 0.7 };
  return null;
}
