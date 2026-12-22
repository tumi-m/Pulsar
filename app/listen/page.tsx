import type { Metadata } from "next";
import { CATALOG } from "@/lib/catalog";
import { SOCIAL } from "@/lib/social";
import type { Release } from "@/lib/types";
import { Listen } from "@/components/room/Listen";
import "@/components/room/room.css";

export const metadata: Metadata = {
  title: "Listening room on Pulsar",
  description: "Four scenes that move with the song: inside the player, down in the groove, sand on a plate, and a record in four dimensions.",
  openGraph: { title: "Listening room on Pulsar", description: "Put a record on and look inside it.", type: "website", images: [SOCIAL] },
};

/** Records to start on when nothing is: spread over the catalogue, and only what the player needs. */
const slim = (r: Release): Release => ({ ...r, tags: r.tags.slice(0, 3), curator_note: "", artwork_blur_hash: undefined, credits: undefined });

export default function ListenPage() {
  const step = Math.max(1, Math.floor(CATALOG.length / 40));
  return <Listen pool={CATALOG.filter((_, i) => i % step === 0).slice(0, 40).map(slim)} />;
}
