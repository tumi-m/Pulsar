import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Sleeve } from "@/components/Sleeve";
import { CATALOG } from "@/lib/catalog";
import { sleeveFor } from "@/lib/sleeve";

describe("the same printed sleeve twice on a page", () => {
  const r = CATALOG.find((r) => sleeveFor(r.artist, r.title, r.genre).art.includes("url(#"))!;
  const html = renderToStaticMarkup(
    <>
      <Sleeve artist={r.artist} title={r.title} genre={r.genre} />
      <Sleeve artist={r.artist} title={r.title} genre={r.genre} />
    </>
  );
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  it("shares no id, so one that is hidden can't take the picture with it", () => {
    expect(ids.length).toBeGreaterThan(1);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("finds every colour it asks for", () => {
    const wanted = [...html.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
    expect(wanted.length).toBe(ids.length);
    expect(wanted.filter((id) => !ids.includes(id))).toEqual([]);
  });
});
