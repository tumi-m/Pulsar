/** A crate of slats with a record coming up out of it. Filled, the record is in. */
export function CrateIcon({ size = 16, className = "", filled = false }: { size?: number; className?: string; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5.2 10.6a6.9 6.9 0 0 1 13.6 0" fill="currentColor" fillOpacity={filled ? 0.28 : 0} />
      <path d="M10.2 10.4a1.9 1.9 0 0 1 3.6 0" fill="currentColor" fillOpacity={filled ? 1 : 0} />
      <path d="M2.9 10.8h18.2v9.6H2.9z M2.9 15.6h18.2 M6.3 10.8v9.6 M17.7 10.8v9.6" />
    </svg>
  );
}
