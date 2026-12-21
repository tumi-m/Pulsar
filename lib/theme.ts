/**
 * Pulsar — Themes
 *
 * A theme is a finish: the paint on the machine. Each one is a real Walkman.
 * The paint itself (housing, its light and shade, the ink printed on it) is
 * CSS, keyed on html[data-finish] in app/styles/finish.css, so it is right
 * before the first paint and changing it renders nothing. What stays here is
 * what JS needs: the name, the swatch, the stage's tone behind the shelf and
 * the wordmark gradient used by share cards. Persisted to localStorage. The
 * onboarding quiz picks a starting finish from the visitor's answers.
 */

export interface Theme {
  id: string;
  name: string;
  swatch: [string, string, string];
  bg: string; // the stage's flat tone, behind the shelf
  hero: string; // wordmark gradient
}

export const THEMES: Theme[] = [
  {
    // The original, 1979. Blue-and-silver housing, orange transport keys.
    id: "tps-l2",
    name: "TPS-L2",
    swatch: ["#4e86c7", "#c6ccd2", "#f2662c"],
    bg: "#0b0d10",
    hero: "linear-gradient(118deg, #e7ebee 0%, #bac2c9 16%, #4e86c7 52%, #f2662c 100%)",
  },
  {
    // WM-F5, 1983 — the yellow splashproof one you took running.
    id: "sports",
    name: "Sports",
    swatch: ["#ffce0a", "#f2662c", "#1c1f22"],
    bg: "#0f0d08",
    hero: "linear-gradient(118deg, #fff6d0 0%, #ffce0a 38%, #f2662c 100%)",
  },
  {
    // WM-D6C Professional — black, chrome, and a record button.
    id: "pro",
    name: "Professional",
    swatch: ["#1a2027", "#bac2c9", "#e23b2e"],
    bg: "#08090b",
    hero: "linear-gradient(118deg, #ffffff 0%, #bac2c9 46%, #e23b2e 100%)",
  },
  {
    // WM-DD9 — champagne and gunmetal, the one built like a watch.
    id: "dd9",
    name: "DD9",
    swatch: ["#c8b487", "#59626b", "#e7ebee"],
    bg: "#0a0a0c",
    hero: "linear-gradient(118deg, #f4ecd8 0%, #c8b487 44%, #8b949d 100%)",
  },
  {
    // The tape rather than the deck: TDK-style J-card cream over oxide brown.
    id: "chrome-tape",
    name: "Chrome Tape",
    swatch: ["#efe4cc", "#3a2a20", "#7ed9ae"],
    bg: "#0c0a09",
    hero: "linear-gradient(118deg, #efe4cc 0%, #c8b487 40%, #7ed9ae 100%)",
  },
];

const KEY = "pulsar_theme_v1";

/**
 * Sets html[data-finish] before the first paint (app/layout.tsx <head>).
 * Without it, or with storage blocked, finish.css paints the default, TPS-L2.
 */
export const FINISH_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(KEY)});if(t&&/^[a-z0-9-]+$/.test(t))document.documentElement.setAttribute("data-finish",t)}catch(e){}})()`;

export function themeById(id: string | null): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

export function loadTheme(): Theme {
  try {
    return themeById(localStorage.getItem(KEY));
  } catch {
    return THEMES[0];
  }
}

export function saveTheme(id: string): void {
  try {
    localStorage.setItem(KEY, id);
    document.documentElement.setAttribute("data-finish", id);
    window.dispatchEvent(new CustomEvent("pulsar-theme-change", { detail: id }));
  } catch {
    /* noop */
  }
}
