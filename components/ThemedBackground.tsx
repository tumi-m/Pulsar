"use client";

import { useTheme } from "@/lib/useTheme";

/** The finish's flat stage tone, live when it changes (the menu, the quiz). */
export function ThemedBackground() {
  const theme = useTheme();
  return <div className="ambient-layer ambient-wash" style={{ background: theme.bg }} />;
}
