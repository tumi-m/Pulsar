import type { MouseEvent, ReactNode } from "react";

/** One line of a menu: the player's, a crate's. The look is `.np-menu` (app/styles/player.css). */
export function MenuRow({
  icon,
  tone,
  label,
  pressed,
  onClick,
  onPointerEnter,
  children,
}: {
  icon: ReactNode;
  tone: string;
  /** When the visible text is split across styled spans. */
  label?: string;
  /** A lamp row (Shuffle, Repeat): toggles in place, the menu stays. */
  pressed?: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  /** Something heavy to start fetching on the way to the press. */
  onPointerEnter?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerEnter={onPointerEnter}
      aria-label={label}
      aria-pressed={pressed}
      className="np-menu-row press-surface flex min-h-[44px] w-full items-center gap-3 px-4 py-2 text-left"
    >
      <span className={`flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full ${tone}`}>{icon}</span>
      <span className="min-w-0 flex-1 text-[14px] text-ink">{children}</span>
      {pressed !== undefined && <span className="np-led" data-on={pressed} aria-hidden />}
    </button>
  );
}
