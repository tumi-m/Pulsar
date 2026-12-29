"use client";

import type { ReactNode } from "react";
import { answered } from "@/lib/early";
import { useTabStops } from "@/lib/useTabStops";

/** The page, between the navigation and the player. */
export function Main({ children }: { children: ReactNode }) {
  useTabStops();
  return (
    <main id="main" className="relative z-content" onClickCapture={answered}>
      {children}
    </main>
  );
}
