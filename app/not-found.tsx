import Link from "next/link";
import { NoticePlate } from "@/components/NoticePlate";

/** Designed 404 — replaces Next's default blank screen. */
export default function NotFound() {
  return (
    <NoticePlate title="Nothing on this side" text="That page doesn’t exist, or the record has moved. Everything else is where you left it.">
      <Link href="/" className="play-key press-key flex h-12 items-center px-5">
        <span className="key-legend text-[14px]">Back to the records</span>
      </Link>
    </NoticePlate>
  );
}
