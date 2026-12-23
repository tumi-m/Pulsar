import { CATALOG } from "../catalog";
import { recordKey } from "../match";
import type { LinerNotes } from "./types";

/**
 * The backs that are already printed: every record in the shop's own
 * catalogue, written by the same model in the same way (agent/sleeves.ts), read
 * over twice, and kept in the repository. They open at once, for everybody,
 * and need no model. Server-only: it is a big book.
 */

export interface Printed extends Omit<LinerNotes, "next" | "plain"> {
  /** By id, so a sleeve doesn't carry three other records around. */
  next: { id: string; why: string }[];
}

let book: Promise<Record<string, Printed>> | null = null;
const open = () => (book ??= import("./book.json").then((m) => m.default as unknown as Record<string, Printed>));

export const toPrint = ({ next, ...n }: LinerNotes): Printed => ({ ...n, next: next.map(({ release, why }) => ({ id: release.id, why })) });

/** A record's back if it is in the book. */
export async function printed(artist: string, title: string): Promise<LinerNotes | null> {
  const page = (await open())[recordKey(artist, title)];
  if (!page) return null;
  const next = page.next.flatMap(({ id, why }) => {
    const release = CATALOG.find((r) => r.id === id);
    return release ? [{ release, why }] : [];
  });
  return { ...page, next };
}
