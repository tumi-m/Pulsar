"use client";

import { useRef } from "react";
import { usePlatter } from "@/lib/physics";

/** The record behind the player's cover. It takes a moment to get up to speed, and coasts to a stop. */
export function Disc({ playing }: { playing: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  usePlatter(ref, playing);
  return <span ref={ref} className="np-disc" aria-hidden />;
}
