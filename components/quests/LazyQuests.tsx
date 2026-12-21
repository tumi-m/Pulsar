"use client";

import { lazyPanel } from "@/lib/lazyPanel";

/**
 * The quests panel and the "step done" strip, fetched after the page. A press
 * of the navbar's counter that beats them waits in lib/events.
 */
export const LazyQuests = lazyPanel(() => import("./Quests").then((m) => m.Quests));
