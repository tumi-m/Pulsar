"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { X, Plus } from "lucide-react";
import type { Release } from "@/lib/types";
import { getCrates, createCrate, inAnyCrate, openCrate, toggleInCrate, inCrate, type Crate } from "@/lib/collection";
import { onRequest, request } from "@/lib/events";
import { coverOf, flyToCrate } from "@/lib/flyToCrate";
import { CrateIcon } from "./CrateIcon";
import { useScrollLock } from "@/lib/useScrollLock";
import { useBackClose } from "@/lib/useBackClose";
import { useDialog } from "@/lib/useDialog";
import { Portal } from "./Portal";
import { sheet, useReducedMotion } from "@/lib/motion";

/**
 * A global "add to crate" picker. Any crate button makes a
 * `pulsar-crate-picker` request (the Release); this single instance puts it in
 * the crate last used, there and then. Pressed again, or asked "which?", it
 * opens, to move the release between crates or start a new one. Rendered once, in the layout (LazyCratePicker), so it answers the
 * player bar on every page.
 */
export function CratePicker() {
  const [release, setRelease] = useState<Release | null>(null);
  const [crates, setCrates] = useState<Crate[]>([]);
  const [newName, setNewName] = useState("");
  const [tick, setTick] = useState(0); // re-render after toggles
  useScrollLock(Boolean(release));
  useBackClose(Boolean(release), () => setRelease(null));
  const dialogRef = useDialog(Boolean(release), { modal: true });

  const reduce = useReducedMotion();
  const refresh = () => setCrates(getCrates());

  useEffect(() => {
    return onRequest("pulsar-crate-picker", (asked) => {
      const which = "which" in asked;
      const r = which ? asked.which : asked;
      // One press keeps it. Which crate is only a question when somebody asks,
      // or when it is in one already.
      if (!which && !inAnyCrate(r.id)) {
        const crate = openCrate();
        // The key that was pressed, for a record with no cover in sight to throw.
        const pressed = document.activeElement;
        if (!toggleInCrate(crate.id, r)) return;
        flyToCrate(coverOf(r.id) ?? (pressed === document.body ? null : pressed), r.artwork_url);
        request("pulsar-toast", { text: `Added to ${crate.name}`, back: "Change", undo: () => request("pulsar-crate-picker", { which: r }) });
        return;
      }
      setRelease(r);
      refresh();
    });
  }, []);

  const close = () => {
    setRelease(null);
    setNewName("");
  };

  return (
    <Portal>
    <AnimatePresence>
      {release && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={close}
            className="fixed inset-0 z-[75] bg-deck/70"
          />
          {/* Centred by a flex wrapper: framer-motion writes `transform` to
              animate y/scale, which wiped -translate-x/y-1/2 and pinned the
              picker's top-left corner to the middle of the screen. */}
          <div className="pointer-events-none fixed inset-0 z-[75] flex items-center justify-center p-4">
          <motion.div
            // A centred dialog at every size; under reduced motion it fades in
            // place instead of rising and scaling.
            {...sheet(reduce, false)}
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={`Add ${release.title} to a crate`}
            className="pointer-events-auto flex max-h-[80dvh] w-[min(90vw,22rem)] flex-col overflow-hidden panel-sky rounded-[28px] shadow-[0_26px_70px_rgb(4_2_16/0.6)] ring-1 ring-ink/10"
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] p-4">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-ink/65">Which crate?</p>
                <p className="truncate text-sm font-semibold text-ink">{release.title}</p>
              </div>
              <button
                onClick={close}
                aria-label="Close"
                className="relative -m-2 flex h-8 w-8 items-center justify-center text-ink/70 hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {crates.map((c) => {
                const on = inCrate(c.id, release.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    onClick={(e) => {
                      const added = toggleInCrate(c.id, release);
                      // Only on ADD. Flying artwork into the crate to say
                      // "removed" would be actively misleading.
                      if (added) flyToCrate(coverOf(release.id) ?? e.currentTarget, release.artwork_url);
                      refresh();
                      setTick((t) => t + 1);
                    }}
                    className="flex w-full items-center gap-3 rounded-[20px] p-2.5 text-left transition-colors hover:bg-white/[0.05]"
                  >
                    <motion.span
                      key={on ? "on" : "off"}
                      initial={on && !reduce ? { scale: 0.7, rotate: -10 } : false}
                      animate={{ scale: 1, rotate: 0 }}
                      transition={{ type: "spring", stiffness: 520, damping: 14 }}
                      className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-2xl border transition-colors ${
                        on ? "border-peach/50 bg-peach/15" : "border-white/[0.12] bg-white/[0.03]"
                      }`}
                    >
                      <CrateIcon size={18} filled={on} className={on ? "text-peach" : "text-ink/70"} />
                    </motion.span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-ink">{c.name}</span>
                      <span className="block text-[13px] text-ink/65">{c.releases.length} saved</span>
                    </span>
                    <span className={`text-[13px] font-medium ${on ? "text-peach" : "text-ink/55"}`}>
                      {on ? "Added" : "Add"}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* create a new crate */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newName.trim()) return;
                const c = createCrate(newName);
                const added = toggleInCrate(c.id, release);
                if (added) flyToCrate(coverOf(release.id) ?? e.currentTarget, release.artwork_url);
                setNewName("");
                refresh();
                setTick((t) => t + 1);
              }}
              className="flex items-center gap-2 border-t border-white/[0.08] p-3"
            >
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="New crate name…"
                className="min-w-0 flex-1 rounded-2xl border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-sm text-ink placeholder:text-ink/60 focus:border-white/30 focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Create crate"
                className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-2xl border border-peach/50 bg-peach/15 text-peach"
              >
                <Plus size={16} />
              </button>
            </form>
            <span className="hidden">{tick}</span>
          </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
    </Portal>
  );
}
