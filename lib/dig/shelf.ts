import type { Release } from "../types";

/**
 * The records the page in front of you has. The Selector is on every page and
 * the wall is on one, so the wall leaves its list here.
 */
let shelf: readonly Release[] = [];
export const setShelf = (releases: readonly Release[]) => void (shelf = releases);
export const getShelf = () => shelf;
/** The wall's list, or the built-in catalogue on a page without the wall. */
export const anyShelf = async (): Promise<readonly Release[]> => (shelf.length ? shelf : (await import("../catalog")).CATALOG);
