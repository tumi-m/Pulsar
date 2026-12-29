"use client";

import { useMemo } from "react";
import { unpack, type Packed } from "@/lib/wire";
import { ReleaseGrid } from "./ReleaseGrid";

/** The home page's records, unpacked (lib/wire). */
export function Wall({ packed }: { packed: Packed[] }) {
  const releases = useMemo(() => packed.map(unpack), [packed]);
  return <ReleaseGrid releases={releases} />;
}
