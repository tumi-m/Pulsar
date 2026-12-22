/**
 * Pulsar: the skies
 *
 * A theme is a sky: the light everything hangs in. Its colours, and the night
 * under it, are CSS keyed on html[data-sky] in app/styles/sky.css, so they are
 * right before the first paint and changing them renders nothing. What stays
 * here is what JS needs: the name, a swatch, the night's own tone and the
 * wordmark gradient used by share cards. Kept in localStorage. The onboarding
 * quiz picks a first sky from the visitor's answers.
 */

export interface Theme {
  id: string;
  name: string;
  swatch: [string, string, string];
  bg: string; // the night under the sky
  hero: string; // wordmark gradient
}

export const THEMES: Theme[] = [
  {
    id: "nebula",
    name: "Nebula",
    swatch: ["#4a2f7a", "#d9708f", "#ffb98a"],
    bg: "#0c0a1d",
    hero: "linear-gradient(112deg, #fff3e4 0%, #ffc3ab 38%, #ff9dbb 62%, #a99bff 100%)",
  },
  {
    id: "solaris",
    name: "Solaris",
    swatch: ["#7a2d4a", "#f0754f", "#ffcf7a"],
    bg: "#160a16",
    hero: "linear-gradient(112deg, #fff4d6 0%, #ffcf7a 40%, #ff8f6b 72%, #ff8fb0 100%)",
  },
  {
    id: "dream",
    name: "Dream",
    swatch: ["#7d62b8", "#ee9cc0", "#8fdcf2"],
    bg: "#130d28",
    hero: "linear-gradient(112deg, #ffffff 0%, #ffd0e0 36%, #c9b3ff 68%, #8fdcf2 100%)",
  },
  {
    id: "sagan",
    name: "Sagan",
    swatch: ["#1e4470", "#6f9fb8", "#ffd08a"],
    bg: "#060d1d",
    hero: "linear-gradient(112deg, #fff6e2 0%, #ffd08a 36%, #9fc9da 70%, #7cc7e8 100%)",
  },
  {
    id: "daybreak",
    name: "Daybreak",
    swatch: ["#8c5c90", "#ffab8a", "#ffe6b0"],
    bg: "#151026",
    hero: "linear-gradient(112deg, #fffaf0 0%, #ffe6b0 34%, #ffab8a 66%, #c79bd0 100%)",
  },
  {
    id: "aurora",
    name: "Aurora",
    swatch: ["#124a50", "#3fae98", "#d8f7b8"],
    bg: "#061017",
    hero: "linear-gradient(112deg, #f6ffe9 0%, #d8f7b8 34%, #6fd3bd 68%, #8f8bff 100%)",
  },
  {
    // For anyone who would rather have no colour at all.
    id: "escher",
    name: "Escher",
    swatch: ["#3c3c43", "#a3a2a8", "#f4f1ea"],
    bg: "#0c0c0f",
    hero: "linear-gradient(112deg, #ffffff 0%, #f4f1ea 40%, #b6b5bb 100%)",
  },
];

const KEY = "pulsar_sky_v1";

/**
 * Sets html[data-sky] before the first paint (app/layout.tsx <head>). Without
 * it, or with storage blocked, sky.css paints the first one, Nebula.
 */
export const SKY_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(KEY)});if(t&&/^[a-z0-9-]+$/.test(t))document.documentElement.setAttribute("data-sky",t)}catch(e){}})()`;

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
    document.documentElement.setAttribute("data-sky", id);
    window.dispatchEvent(new CustomEvent("pulsar-theme-change", { detail: id }));
  } catch {
    /* noop */
  }
}
