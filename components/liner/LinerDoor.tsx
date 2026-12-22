"use client";

import { RotateCw } from "lucide-react";

/** The way to the back of a sleeve. */
export function LinerDoor({ onOpen, onWarm, className = "" }: { onOpen: () => void; onWarm?: () => void; className?: string }) {
  return (
    <button
      type="button"
      onPointerEnter={onWarm}
      onFocus={onWarm}
      onClick={onOpen}
      className={`group inline-flex min-h-11 items-center gap-2 text-left text-[15px] font-medium text-ink/90 hover:text-ink ${className}`}
    >
      <RotateCw size={16} className="flex-shrink-0 text-lilac transition-transform duration-base ease-out [@media(hover:hover)]:group-hover:rotate-90" aria-hidden />
      <span className="underline decoration-ink/35 underline-offset-4 group-hover:decoration-ink">Turn it over and read the back</span>
    </button>
  );
}
