"use client";

import { lazyPanel } from "@/lib/lazyPanel";

/** The Selector, fetched after the page. A press that beats it waits in lib/events. */
export const LazySelector = lazyPanel(() => import("./Selector").then((m) => m.Selector));
