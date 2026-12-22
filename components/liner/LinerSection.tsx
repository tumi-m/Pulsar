"use client";

import { useState } from "react";
import { lazyPanel } from "@/lib/lazyPanel";
import type { Release } from "@/lib/types";
import { LinerDoor } from "./LinerDoor";

const load = () => import("./LinerNotes");
const LinerNotes = lazyPanel(() => load().then((m) => m.LinerNotes), { loading: () => <div className="h-[240px]" aria-hidden /> });

/** On a record's own page: the way to the back of its sleeve, and then the back. */
export function LinerSection({ release }: { release: Release }) {
  const [over, setOver] = useState(false);
  return (
    <section className="mx-auto max-w-[1252px] px-5 pt-2 md:px-9" aria-label="Liner notes">
      {over ? <LinerNotes release={release} /> : <LinerDoor onOpen={() => setOver(true)} onWarm={() => void load().catch(() => {})} className="!text-[16px]" />}
    </section>
  );
}
