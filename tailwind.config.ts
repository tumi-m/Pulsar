import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  // `space-y-*` and `divide-*` are written against "anything that isn't hidden,
  // after anything that isn't hidden", which could be any element: with one of
  // them on the site, adding a panel or a toast to the page makes the browser
  // work the whole page out again. Use a gap, or .ruled (globals.css).
  corePlugins: { space: false, divideWidth: false, divideColor: false, divideStyle: false, divideOpacity: false },
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // Every ring carries this shadow at no size. White by default, it showed
      // as a pale halo whenever a ring's shadow was blended with another.
      ringOffsetColor: { DEFAULT: "transparent" },
      /* The dusk palette. Values live as CSS custom properties in
         app/globals.css; see the comment there for what each colour is for.

         Each reads the -rgb channel twin with <alpha-value>, because that is
         the only shape Tailwind 3 can apply `/60`-style opacity to. A bare
         `var(--x)` here silently drops every opacity-modified class. */
      colors: {
        deck: {
          DEFAULT: "rgb(var(--deck-900-rgb) / <alpha-value>)",
          600: "rgb(var(--deck-600-rgb) / <alpha-value>)",
          700: "rgb(var(--deck-700-rgb) / <alpha-value>)",
          800: "rgb(var(--deck-800-rgb) / <alpha-value>)",
          900: "rgb(var(--deck-900-rgb) / <alpha-value>)",
        },
        chrome: {
          DEFAULT: "rgb(var(--chrome-500-rgb) / <alpha-value>)",
          100: "rgb(var(--chrome-100-rgb) / <alpha-value>)",
          300: "rgb(var(--chrome-300-rgb) / <alpha-value>)",
          500: "rgb(var(--chrome-500-rgb) / <alpha-value>)",
          700: "rgb(var(--chrome-700-rgb) / <alpha-value>)",
        },
        ink: {
          DEFAULT: "rgb(var(--ink-100-rgb) / <alpha-value>)",
          100: "rgb(var(--ink-100-rgb) / <alpha-value>)",
          400: "rgb(var(--ink-400-rgb) / <alpha-value>)",
          600: "rgb(var(--ink-600-rgb) / <alpha-value>)",
        },
        peach: "rgb(var(--peach-rgb) / <alpha-value>)",
        lilac: "rgb(var(--lilac-rgb) / <alpha-value>)",
        butter: "rgb(var(--butter-rgb) / <alpha-value>)",
        rose: "rgb(var(--rose-rgb) / <alpha-value>)",
        aqua: "rgb(var(--aqua-rgb) / <alpha-value>)",
        cream: "rgb(var(--cream-rgb) / <alpha-value>)",
        tape: "rgb(var(--tape-brown-rgb) / <alpha-value>)",
      },
      fontFamily: {
        display: ["var(--font-body)", "system-ui", "sans-serif"],
        body: ["var(--font-body)", "system-ui", "sans-serif"],
        mono: ["var(--font-body), sans-serif", { fontFeatureSettings: '"tnum"' }],
      },
      backgroundImage: {
        /* The two signature surfaces. Their values live in app/globals.css so a
           single edit changes the brand everywhere; they used to be pasted as
           literals at ten call sites. */
        faceplate: "var(--grad-faceplate)",
        transport: "var(--grad-transport)",
      },
      /* The motion scale (lib/motion.ts DUR / EASE / SPRING_CSS), read from the
         custom properties in app/globals.css so reduced motion can zero them
         in one place. `ease-out` and `ease-in` deliberately replace Tailwind's
         defaults: there is one "out" in this app, and it is EASE.out.

         `ease-[cubic-bezier(0.22,1,0.36,1)]` emitted NO CSS: tailwindcss-animate
         also registers ease-*, the arbitrary value is ambiguous, and Tailwind
         drops it. Three layout transitions ran on the default curve instead.
         A named token is unambiguous; `settle` is kept as EASE.out's old name. */
      transitionDuration: {
        instant: "var(--dur-instant)",
        fast: "var(--dur-fast)",
        base: "var(--dur-base)",
        slow: "var(--dur-slow)",
        /* Pair with ease-spring: the spring's own settle time. */
        spring: "var(--spring-ms)",
      },
      transitionTimingFunction: {
        out: "var(--ease-out)",
        in: "var(--ease-in)",
        inout: "var(--ease-inout)",
        spring: "var(--spring)",
        settle: "cubic-bezier(0.22, 1, 0.36, 1)",
      },
      /* The layering ladder (app/globals.css --z-*). Use these, not z-[57]. */
      zIndex: {
        content: "10",
        chrome: "40",
        player: "50",
        panel: "60",
        modal: "70",
        toast: "80",
        flight: "90",
      },
      animation: {
        "float": "float 6s ease-in-out infinite",
        "float-slow": "float 10s ease-in-out infinite",
        "drift": "drift 20s linear infinite",
        "spin-slow": "spin 20s linear infinite",
        "gravity-drop": "gravityDrop 0.8s cubic-bezier(0.25, 0.46, 0.45, 0.94) forwards",
        "particle-rise": "particleRise 4s ease-out forwards",
        "scanline": "scanline 8s linear infinite",
      },
      keyframes: {
        float: {
          "0%, 100%": { transform: "translateY(0px)" },
          "50%": { transform: "translateY(-20px)" },
        },
        drift: {
          "0%": { transform: "translateX(0) translateY(0)" },
          "25%": { transform: "translateX(10px) translateY(-15px)" },
          "50%": { transform: "translateX(-5px) translateY(-30px)" },
          "75%": { transform: "translateX(-15px) translateY(-15px)" },
          "100%": { transform: "translateX(0) translateY(0)" },
        },
        gravityDrop: {
          "0%": { transform: "translateY(-100px)", opacity: "0" },
          "60%": { transform: "translateY(10px)", opacity: "1" },
          "80%": { transform: "translateY(-5px)" },
          "100%": { transform: "translateY(0px)", opacity: "1" },
        },
        particleRise: {
          "0%": { transform: "translateY(0) scale(1)", opacity: "1" },
          "100%": { transform: "translateY(-200px) scale(0)", opacity: "0" },
        },
        scanline: {
          "0%": { transform: "translateY(-100%)" },
          "100%": { transform: "translateY(100vh)" },
        },
      },
      boxShadow: {
        /* Light from the thing itself, over the depth it hangs at. */
        peach: "0 0 26px rgba(255,171,143,0.38), 0 0 70px rgba(255,171,143,0.16)",
        lilac: "0 0 26px rgba(169,155,255,0.38), 0 0 70px rgba(169,155,255,0.16)",
        butter: "0 0 26px rgba(255,223,158,0.38), 0 0 70px rgba(255,223,158,0.16)",
        rose: "0 0 26px rgba(255,111,145,0.38), 0 0 70px rgba(255,111,145,0.16)",
        /* A soft key, and the same key held down. */
        key: "inset 0 0 0 1px rgba(246,241,255,0.1), 0 6px 20px rgba(6,3,20,0.35)",
        keyed: "inset 0 0 0 1px rgba(246,241,255,0.14)",
        "card-hover": "0 30px 80px rgba(6,3,20,0.7), 0 0 60px rgba(169,155,255,0.14)",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};

export default config;
