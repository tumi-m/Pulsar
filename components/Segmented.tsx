"use client";

/**
 * A row of keys in one recessed well, one of them down. Used for every
 * pick-one setting (order, format, release type), so they all read alike.
 */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string; hint?: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex rounded-full bg-white/[0.07] p-1 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            title={o.hint}
            aria-pressed={on}
            onClick={() => onChange(o.id)}
            className={`min-h-9 flex-1 whitespace-nowrap rounded-full px-2.5 text-[13px] font-semibold transition-colors duration-instant ${
              on
                ? "bg-cream text-deck"
                : "text-ink/75 hover:text-ink active:bg-white/[0.06]"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
