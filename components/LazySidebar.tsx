"use client";

import dynamic from "next/dynamic";

/**
 * The menu, fetched after the page: it draws nothing until ☰ is pressed, and a
 * press that beats it waits for it (lib/events request/onRequest).
 */
export const LazySidebar = dynamic(() => import("./Sidebar").then((m) => m.Sidebar), { ssr: false });
