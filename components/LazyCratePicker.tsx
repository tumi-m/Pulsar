"use client";

import { lazyPanel } from "@/lib/lazyPanel";

/** The "add to which crate?" picker, fetched after the page. A press that beats it waits in lib/events. */
export const LazyCratePicker = lazyPanel(() => import("./CratePicker").then((m) => m.CratePicker));
