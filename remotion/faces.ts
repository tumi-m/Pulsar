import { useLayoutEffect } from "react";
import { staticFile, useDelayRender } from "remotion";

/**
 * The video's cuts of type, from public/fonts, loaded by the composition
 * itself. The CLI, the preview and the browser exporter each draw in their own
 * document, and the exporter's canvas can't ask next/font's variable file for
 * an expanded width; static cuts under their own names are the same everywhere.
 */
const FACES: { family: string; file: string; weight: string; range?: string }[] = [
  { family: "Pulsar Wide", file: "fonts/archivo-wide-300.woff2", weight: "300" },
  { family: "Pulsar Text", file: "fonts/archivo-500.woff2", weight: "500" },
  { family: "Pulsar Hand", file: "fonts/covered-by-your-grace.woff2", weight: "400" },
  // The same pen in another alphabet.
  { family: "Pulsar Hand", file: "fonts/caveat-cyrillic-600.woff2", weight: "400", range: "U+0400-04FF" },
];

let loading: Promise<unknown> | null = null;
let ready = false;

export function loadFaces(): Promise<unknown> {
  if (typeof document === "undefined" || typeof FontFace === "undefined" || !document.fonts) return Promise.resolve();
  return (loading ??= Promise.all(
    FACES.map(async ({ family, file, weight, range }) => {
      const face = new FontFace(family, `url(${staticFile(file)}) format("woff2")`, { weight, display: "block", unicodeRange: range ?? "U+0-10FFFF" });
      document.fonts.add(await face.load());
    })
  ).then(
    () => (ready = true),
    (err: unknown) => {
      // A missing face is drawn in the next one along; it shouldn't fail the video.
      loading = null;
      console.warn("Crate video: a font failed to load", err);
    }
  ));
}

/** No frame is captured until the type is there. */
export function useFaces() {
  const { delayRender, continueRender } = useDelayRender();
  useLayoutEffect(() => {
    if (ready) return;
    const handle = delayRender("Loading the video's type");
    void loadFaces().finally(() => continueRender(handle));
  }, [delayRender, continueRender]);
}
