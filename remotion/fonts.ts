import archivo from "./assets/archivo-variable.woff2";

/**
 * For the CLI and Studio only: the site's own variable face, which printed
 * sleeves (lib/sleeve/print.ts) are set in. In the app next/font has already
 * put it on <body>; here it is registered, and put there, by hand. The video's
 * other type is loaded by the composition (faces.ts).
 */
if (typeof document !== "undefined" && typeof FontFace !== "undefined") {
  const face = new FontFace("Archivo", `url(${archivo}) format("woff2")`, { weight: "100 900", stretch: "62% 125%" });
  document.fonts.add(face);
  void face.load().catch(() => {});
  document.body.style.fontFamily = "Archivo, sans-serif";
}
