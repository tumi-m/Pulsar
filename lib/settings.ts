/**
 * Pulsar — small persisted UI settings (AI mode + release-type filter).
 * Each setter broadcasts an event so decoupled components stay in sync.
 */

export type AiMode = "survey" | "chat";
export type ShowType = "all" | "album" | "ep" | "single";

/** As the menu and the filter panel offer them. */
export const SHOW_TYPES: readonly { id: ShowType; label: string }[] = [
  { id: "all", label: "All" },
  { id: "album", label: "Albums" },
  { id: "ep", label: "EPs" },
  { id: "single", label: "Tracks" },
];

const AI_KEY = "pulsar_ai_mode";
const TYPE_KEY = "pulsar_show_type";

export function loadAiMode(): AiMode {
  try {
    return (localStorage.getItem(AI_KEY) as AiMode) === "survey" ? "survey" : "chat";
  } catch {
    return "chat";
  }
}
export function saveAiMode(m: AiMode) {
  try {
    localStorage.setItem(AI_KEY, m);
    // (pulsar-ai-mode-change retired — no live listener; mode is read on mount.)
  } catch {
    /* noop */
  }
}

export function loadShowType(): ShowType {
  try {
    const v = localStorage.getItem(TYPE_KEY) as ShowType;
    return ["all", "album", "ep", "single"].includes(v) ? v : "all";
  } catch {
    return "all";
  }
}
export function saveShowType(t: ShowType) {
  try {
    localStorage.setItem(TYPE_KEY, t);
  } catch {
    /* noop */
  }
  // Said even where nothing can be kept: the wall changes for this visit.
  window.dispatchEvent(new CustomEvent("pulsar-type-change", { detail: t }));
}
