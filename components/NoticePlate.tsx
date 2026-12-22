"use client";

import { useRef, type ReactNode } from "react";
import { usePlate } from "@/lib/usePlate";

/** A page with only something to say (a missing page, a crash), adrift in the middle of the sky. */
export function NoticePlate({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  usePlate(ref);
  return (
    <section ref={ref} className="hero hero-page">
      <div className="hero-dusk" aria-hidden />
      <div className="mx-auto flex min-h-[62svh] max-w-screen-md flex-col items-center justify-center text-center">
        <h1 className="hero-title max-w-[16ch]">{title}</h1>
        <p className="mt-5 max-w-[48ch] text-[16px] leading-relaxed text-cream/85 md:text-[18px]">{text}</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">{children}</div>
      </div>
    </section>
  );
}
