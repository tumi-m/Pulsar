"use client";

import { useRef, type ReactNode } from "react";
import { plateFit, usePlate } from "@/lib/usePlate";

/** A page with only something to say (a missing page, a crash), printed on the machine's paint. */
export function NoticePlate({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  usePlate(ref);
  return (
    <section ref={ref} className="hero-plate housing">
      <div className="mx-auto flex min-h-[62svh] max-w-screen-2xl flex-col justify-end px-4 pb-8 pt-[92px] md:px-7 md:pb-12 lg:px-9">
        <h1 className="hero-title max-w-[16ch]" style={plateFit(title)}>
          {title}
        </h1>
        <p className="mt-3 max-w-[48ch] text-[16px] leading-snug md:text-[19px]">{text}</p>
        <div className="mt-6 flex flex-wrap items-center gap-2.5">{children}</div>
      </div>
      <div className="housing-trim" aria-hidden />
    </section>
  );
}
