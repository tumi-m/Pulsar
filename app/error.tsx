"use client";

import { useEffect } from "react";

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
    <div className="flex min-h-screen flex-col items-center justify-center gap-5 px-6 text-center">
      <h1
        className="text-4xl font-bold tracking-tight md:text-6xl"
        style={{
          backgroundImage: "var(--grad-faceplate)",
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          WebkitTextFillColor: "transparent",
        }}
      >
        Pulsar
      </h1>
      <p className="text-[13px] font-semibold text-ink/65">
        Something skipped
      </p>
      <p className="max-w-sm text-[13px] leading-relaxed text-ink/70">
        The page hit an error while loading. Trying again usually clears it.
      </p>

      <div className="mt-2 flex flex-col items-center gap-2">
        <button
          onClick={reset}
          className="min-h-[44px] rounded-full px-6 py-2.5 text-[13px] font-semibold text-deck transition-transform hover:scale-105 active:scale-95"
          style={{
            background: "var(--grad-transport)",
            boxShadow: "0 6px 18px rgba(242,102,44,0.4)",
          }}
        >
          Try again
        </button>
        <button
          onClick={() => {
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
          className="py-1 text-[13px] font-semibold text-ink/55 hover:text-ink/70"
        >
          Reset saved data &amp; reload
        </button>
      </div>

      {error.digest && (
        <p className="mt-4 font-mono text-[13px] text-ink/55">ref: {error.digest}</p>
      )}
    </div>
  );
}
