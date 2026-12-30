"use client";

import { startTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import { NoticePlate } from "@/components/NoticePlate";

/**
 * Nobody who might have the record would say. Not the same as its being gone
 * (not-found.tsx), and it used to look the same.
 */
export default function NobodySaid({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  useEffect(() => console.error("[pulsar] a record's page:", error), [error]);
  return (
    <NoticePlate title="Nobody’s answering" text="We couldn’t reach whoever has this record. It’s most likely still there, so give it a minute.">
      <button
        type="button"
        // The page is made on the server, so that is who has to try again.
        onClick={() => startTransition(() => (router.refresh(), reset()))}
        className="play-key press-key flex h-12 items-center px-5"
      >
        <span className="key-legend text-[14px]">Try again</span>
      </button>
    </NoticePlate>
  );
}
