import nextConfig from "eslint-config-next";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "playwright-report/**",
      "test-results/**",
      "coverage/**",
      "playwright/.cache/**",
      // Vendored agent skills (third-party examples, linted upstream) and the
      // Motion Canvas sub-project, which has its own package and toolchain.
      ".claude/**",
      "explainers/**",
      "out/**",
      "motion/out/**",
    ],
  },
  ...nextConfig,
  {
    plugins: {
      "@typescript-eslint": tseslint.plugin,
      "react-hooks": reactHooks,
    },
    rules: {
      // The existing codebase has never been linted; keep the gate meaningful
      // without blocking on style issues that predate this phase.
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "react/no-unescaped-entities": "off",
      // react-hooks v7 added strict rules that flag pre-existing patterns across
      // the codebase. Downgrade to warnings for a green baseline; the real
      // instances are tracked for Phase 1+ cleanup.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/static-components": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/immutability": "warn",
    },
  },
  {
    // One motion scale (docs/redesign.md §2.7): springs and durations come from
    // lib/motion (SPRING, SPRING_SOFT, DUR, swap/fadeUp/pop/sheet) or the CSS
    // tokens, never a number typed into a component. A warning while the
    // existing literals are swept (W1–W3); the calm gate (W4-A) makes it an
    // error.
    files: ["components/**/*.{js,jsx,ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "warn",
        {
          selector:
            'Property[key.name=/^(stiffness|damping|duration)$/][value.type="Literal"]',
          message:
            "Motion literal: use SPRING / SPRING_SOFT / DUR (or a variant helper) from lib/motion instead of a numeric stiffness, damping or duration.",
        },
      ],
    },
  },
];

export default eslintConfig;
