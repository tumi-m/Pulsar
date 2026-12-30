import { afterEach, describe, expect, it, vi } from "vitest";
import { safeFileName, songRows, toCsv, toText } from "@/lib/exportFiles";
import type { Release } from "@/lib/types";

const rec = (artist: string, title: string, type: Release["type"] = "single") => ({ id: title, artist, title, type }) as Release;
const album = (names: string[]) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ tracks: names.map((title) => ({ title })) }));
afterEach(() => vi.restoreAllMocks());

describe("a crate as a file", () => {
  it("writes albums as their songs, in the crate's order", async () => {
    album(["Archangel", "Near Dark"]);
    const rows = await songRows([rec("Sade", "Smooth Operator"), rec("Burial", "Untrue", "album"), rec("Moby", "Porcelain")], "albums");
    expect(toText(rows)).toBe("Sade - Smooth Operator\nBurial - Archangel\nBurial - Near Dark\nMoby - Porcelain");
  });

  it("keeps an album whose songs couldn't be fetched, and marks it", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await songRows([rec("Burial", "Untrue - EP", "ep")], "albums")).toEqual([{ title: "Untrue", artist: "Burial", album: "Untrue", unresolved: true }]);
  });

  it("holds quotes, commas and line ends inside a cell", () => {
    expect(toCsv([{ title: 'The "Best", ever\nreally', artist: "Tyler, The Creator", album: "" }])).toBe('Title,Artist,Album\r\n"The ""Best"", ever\nreally","Tyler, The Creator",""');
  });

  it("gives a spreadsheet nothing to run, and leaves albums that are only a sign alone", () => {
    const row = (title: string) => toCsv([{ title, artist: "x", album: "" }]).split("\r\n")[1].split(",")[0];
    expect(row(`=HYPERLINK("http://bad.example","Free")`)).toBe(`"'=HYPERLINK(""http://bad.example""`);
    expect(row("=cmd|' /C calc'!A0")).toBe(`"'=cmd|' /C calc'!A0"`);
    expect(row("@SUM(1+1)*cmd|' /C calc'!A0")[1]).toBe("'");
    for (const t of ["=", "+", "-", "÷", "@ My Best", "-Ophelia", "(I Can't Get No) Satisfaction"]) expect(row(t)).toBe(`"${t}"`);
  });

  it("names the file something every computer takes", () => {
    expect(safeFileName('AC/DC: "Best" <of>?')).toBe("AC DC Best of");
    expect(safeFileName("...")).toBe("Pulsar crate");
  });
});
