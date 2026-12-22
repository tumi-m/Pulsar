"use client";

import type { ReactNode } from "react";
import { answered } from "@/lib/early";

/** The page, between the navigation and the player. */
export function Main({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="relative z-content" onClickCapture={answered}>
      {children}
    </main>
  );
}
