"use client";

import { useEffect } from "react";
import { NoticePlate } from "@/components/NoticePlate";

/**
 * Route-level error boundary.
 *
 * Without this, any throw during render or hydration replaces the entire page
 * with Next's bare "Application error: a client-side exception has occurred"
 * screen — no branding, no way back, and nothing logged. This at least keeps
 * the user in the product and gives them a recovery action.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Surfaces in the browser console and in Vercel's logs via the digest.
    console.error("[pulsar] route error:", error);
  }, [error]);

  return (
    <NoticePlate title="The tape jammed" text="Something went wrong while this page was loading. Trying again usually clears it.">
      <button type="button" onClick={reset} className="play-key press-key flex h-12 items-center px-5">
        <span className="key-legend text-[14px]">Try again</span>
      </button>
      <button
        type="button"
        onClick={() => {
          if (!window.confirm("This clears the crates, favorites and quests saved in this browser. Reset?")) return;
          // Locally-stored state (a corrupt crate, a stale grid zoom) is a
          // plausible cause, so offer a clean slate as a last resort.
          // Narrowly scoped: never wipe auth verifiers/tokens or the whole
          // store — only PULSAR-namespaced UI keys.
          try {
            const drop: string[] = [];
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k && k.startsWith("pulsar")) drop.push(k);
            }
            drop.forEach((k) => localStorage.removeItem(k));
            sessionStorage.clear();
          } catch {
            /* storage unavailable */
          }
          window.location.href = "/";
        }}
        className="alu-key press-key flex h-12 items-center px-4"
      >
        <span className="key-legend text-[14px]">Reset saved data and reload</span>
      </button>
      {error.digest && <p className="w-full pt-2 text-[14px]">Reference: {error.digest}</p>}
    </NoticePlate>
  );
}
