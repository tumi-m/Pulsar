"use client";

import { lazyPanel } from "@/lib/lazyPanel";

/** Exports and short messages, fetched after the page; a request made first waits in lib/events. */
export const LazyExportCenter = lazyPanel(() => import("./ExportCenter").then((m) => m.ExportCenter));
