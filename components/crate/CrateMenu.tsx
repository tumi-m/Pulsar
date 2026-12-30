"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { MoreHorizontal } from "lucide-react";
import { fadeUp, useReducedMotion } from "@/lib/motion";
import type { SheetModule } from "@/lib/useSheetModule";

/** The things a crate can do that you don't want every time you open it. */
export function CrateMenu({
  label,
  BackStep,
  focus = false,
  onShut,
  children,
}: {
  label: string;
  BackStep: SheetModule["BackStep"];
  /** Come back from something it started: the focus goes to its key. */
  focus?: boolean;
  /** However it was shut: a question it had asked is not still being asked the next time. */
  onShut?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const key = useRef<HTMLButtonElement>(null);
  const here = useRef(focus);
  useEffect(() => {
    if (here.current) key.current?.focus();
    here.current = false;
  }, []);
  const close = () => {
    // Back where they were, unless the row took them somewhere.
    if (box.current?.contains(document.activeElement)) key.current?.focus();
    setOpen(false);
  };
  const shut = useRef(onShut);
  useEffect(() => {
    shut.current = onShut;
  });
  useEffect(() => {
    if (open) return () => shut.current?.();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("focusin", away);
    };
  }, [open]);
  return (
    <div ref={box} className="relative flex-shrink-0">
      <button ref={key} type="button" onClick={() => setOpen((o) => !o)} aria-label={label} aria-expanded={open} className="panel-key">
        <MoreHorizontal size={20} aria-hidden />
      </button>
      {open && <BackStep onBack={close} />}
      <AnimatePresence>
        {open && (
          <motion.div
            role="group"
            aria-label={label}
            variants={fadeUp(reduced, -8)}
            initial="hidden"
            animate="show"
            exit="exit"
            className="np-menu absolute right-0 top-full z-20 mt-1.5 w-[272px] pt-2"
          >
            {children(close)}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
