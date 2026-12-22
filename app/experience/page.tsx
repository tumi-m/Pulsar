import type { Metadata } from "next";
import { CATALOG } from "@/lib/catalog";
import { SOCIAL } from "@/lib/social";
import type { Release } from "@/lib/types";
import { CrateRoom } from "@/components/shop/CrateRoom";
import "@/components/room/room.css";
import "@/components/shop/shop.css";

export const metadata: Metadata = {
  title: "Your crate in 3D on Pulsar",
  description: "Your records in a crate you can dig through, with a key that switches the gravity off.",
  openGraph: { title: "Your crate in 3D on Pulsar", description: "Dig through your records, then switch the gravity off.", type: "website", images: [SOCIAL] },
};

/** What's in it for somebody whose own is empty: spread over the catalogue, and only what a sleeve and the player need. */
const slim = (r: Release): Release => ({ ...r, tags: r.tags.slice(0, 3), curator_note: "", artwork_blur_hash: undefined, credits: undefined });

export default function CratePage() {
  const step = Math.max(1, Math.floor(CATALOG.length / 24));
  return <CrateRoom ours={CATALOG.filter((_, i) => i % step === 0).slice(0, 24).map(slim)} />;
}
