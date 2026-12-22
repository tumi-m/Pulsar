"use client";

import { lazyPanel } from "@/lib/lazyPanel";

/** "Listen with", fetched after the page. A press that beats it waits in lib/events. */
export const LazyServices = lazyPanel(() => import("./ServicesPanel").then((m) => m.ServicesPanel));
