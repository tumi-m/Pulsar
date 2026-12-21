"use client";

import { lazyPanel } from "@/lib/lazyPanel";

/**
 * The menu, fetched after the page: it draws nothing until ☰ is pressed, and a
 * press that beats it waits for it (lib/events request/onRequest).
 */
export const LazySidebar = lazyPanel(() => import("./Sidebar").then((m) => m.Sidebar));
