"use client";

import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { lazyPanel } from "@/lib/lazyPanel";
import type { LinerNotes as Notes } from "@/lib/liner/types";
import { useReducedMotion } from "@/lib/motion";
import type { Release } from "@/lib/types";
import { Back } from "./Back";
import { LinerDoor } from "./LinerDoor";

const load = () => import("./LinerNotes");
const LinerNotes = lazyPanel(() => load().then((m) => m.LinerNotes), { loading: () => <div className="h-[240px]" aria-hidden /> });

/** On a record's own page: the back of its sleeve if it is printed, or the way to it. */
export function LinerSection({ release, notes }: { release: Release; notes?: Notes | null }) {
  const [over, setOver] = useState(false);
  return (
    <section className="mx-auto max-w-[1252px] px-5 pt-2 md:px-9" aria-label="Liner notes">
      {notes ? (
        <Turning>
          <Back release={release} notes={notes} />
        </Turning>
      ) : over ? (
        <LinerNotes release={release} />
      ) : (
        <LinerDoor onOpen={() => setOver(true)} onWarm={() => void load().catch(() => {})} className="!text-[16px]" />
      )}
    </section>
  );
}

/** Comes round the last of the way as it is scrolled to. Printed flat for anybody whose page isn't live yet, or who could see it already. */
function Turning({ children }: { children: React.ReactNode }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced || typeof IntersectionObserver === "undefined" || el.getBoundingClientRect().top < window.innerHeight) return;
    setAway(true);
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      setAway(false);
      io.disconnect();
    }, { rootMargin: "0px 0px -18% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [reduced]);
  return (
    <div ref={ref} className="liner" style={{ perspective: 1500 }}>
      <motion.div
        className="liner-turn"
        initial={false}
        animate={away ? { rotateY: -72, opacity: 0 } : { rotateY: 0, opacity: 1 }}
        transition={away ? { duration: 0 } : { rotateY: { type: "spring", stiffness: 90, damping: 16, mass: 1 }, opacity: { duration: 0.18 } }}
      >
        {children}
      </motion.div>
    </div>
  );
}
