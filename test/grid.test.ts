import { describe, it, expect } from "vitest";
import {
  clampCols,
  computeCols,
  colsForWidth,
  gridGrouping,
  groupForCols,
  isCompact,
  parseZoom,
  prepaintAttrs,
  relativeDayLabel,
  buildDateSections,
  buildAllSectionHeaders,
  SECTION_MIN,
  SECTION_ROW,
  rangeLabel,
  GRID_MIN,
  GRID_MAX,
} from "@/lib/grid";
import type { Release } from "@/lib/types";

const rel = (artist: string, title: string, date: string): Release =>
  ({
    id: `${artist}-${title}`,
    artist,
    title,
    type: "album",
    artwork_url: "",
    release_date: date,
    genre: null,
    tags: [],
    mood: null,
    spotify: null,
    apple_music: null,
    tidal: null,
    soundcloud: null,
    youtube_music: null,
  boomplay: null,
    created_at: `${date}T00:00:00Z`,
    curator_note: null,
  }) as Release;

describe("clampCols", () => {
  it("clamps to the 2–8 range", () => {
    expect(clampCols(0)).toBe(2);
    expect(clampCols(-3)).toBe(2);
    expect(clampCols(2)).toBe(2);
    expect(clampCols(5)).toBe(5);
    expect(clampCols(8)).toBe(8);
    expect(clampCols(100)).toBe(8);
  });
  it("exposes GRID_MIN=2 and GRID_MAX=8", () => {
    expect(GRID_MIN).toBe(2);
    expect(GRID_MAX).toBe(8);
  });
});

describe("computeCols", () => {
  it("adds zoom to base and clamps", () => {
    expect(computeCols(3, 0)).toBe(3);
    expect(computeCols(3, 2)).toBe(5);
    expect(computeCols(3, -2)).toBe(2); // clamped to min
    expect(computeCols(6, 5)).toBe(8); // clamped to max
  });
});

describe("colsForWidth — the width's base columns (Tailwind sm/md/lg/xl)", () => {
  it("2 below 640, 3 below 768, 4 below 1024, 5 below 1280, else 6", () => {
    expect(colsForWidth(0)).toBe(2);
    expect(colsForWidth(320)).toBe(2);
    expect(colsForWidth(639)).toBe(2);
    expect(colsForWidth(640)).toBe(3);
    expect(colsForWidth(767)).toBe(3);
    expect(colsForWidth(768)).toBe(4);
    expect(colsForWidth(1023)).toBe(4);
    expect(colsForWidth(1024)).toBe(5);
    expect(colsForWidth(1279)).toBe(5);
    expect(colsForWidth(1280)).toBe(6);
    expect(colsForWidth(2560)).toBe(6);
  });
  it("plus a zoom, clamped, is the grid's column count", () => {
    expect(computeCols(colsForWidth(390), 0)).toBe(2);
    expect(computeCols(colsForWidth(390), 3)).toBe(5);
    expect(computeCols(colsForWidth(1280), -6)).toBe(2);
    expect(computeCols(colsForWidth(1280), 6)).toBe(8);
  });
});

describe("parseZoom — the stored pinch delta", () => {
  it("reads whole numbers, rounds fractions, and treats anything unreadable as 0", () => {
    expect(parseZoom(null)).toBe(0);
    expect(parseZoom(undefined)).toBe(0);
    expect(parseZoom("")).toBe(0);
    expect(parseZoom("2")).toBe(2);
    expect(parseZoom("-3")).toBe(-3);
    expect(parseZoom("2.6")).toBe(3);
    expect(parseZoom("abc")).toBe(0);
    expect(parseZoom("Infinity")).toBe(0);
  });
});

describe("gridGrouping — thresholds + Latest-view-only rule", () => {
  const base = { searching: false, view: "latest" };
  it("cols 5 → day, 6 → month, 7+ → year, <5 → none", () => {
    expect(gridGrouping({ ...base, cols: 4 })).toBe("none");
    expect(gridGrouping({ ...base, cols: 5 })).toBe("day");
    expect(gridGrouping({ ...base, cols: 6 })).toBe("month");
    expect(gridGrouping({ ...base, cols: 7 })).toBe("year");
    expect(gridGrouping({ ...base, cols: 8 })).toBe("year");
  });
  it("disabled while searching", () => {
    expect(gridGrouping({ cols: 7, view: "latest", searching: true })).toBe("none");
  });
  // Changed on purpose (docs/redesign.md §4.3: "gridGrouping() drops
  // detailOpen"). This test pinned "disabled while a detail sheet is open":
  // the headers are CSS-only now, and the album push keeps the grouping, so
  // the input is gone. An extra key is simply not part of the decision.
  it("takes no detail-open input: an open album doesn't change the grouping", () => {
    const withExtra = { cols: 7, view: "latest", searching: false, detailOpen: true } as unknown as Parameters<
      typeof gridGrouping
    >[0];
    expect(gridGrouping(withExtra)).toBe("year");
  });
  it("disabled outside the Latest view", () => {
    expect(gridGrouping({ cols: 7, view: "streamed", searching: false })).toBe("none");
    expect(gridGrouping({ cols: 7, view: "foryou", searching: false })).toBe("none");
  });
  it("groupForCols and isCompact carry the thresholds the pre-paint script uses", () => {
    expect([4, 5, 6, 7, 8].map(groupForCols)).toEqual(["none", "day", "month", "year", "year"]);
    // A phone's stamps, a laptop's covers.
    expect([2, 3, 4, 5, 6, 8].map((c) => isCompact(c, 390))).toEqual([false, false, false, true, true, true]);
    expect([5, 6, 7, 8].map((c) => isCompact(c, 1440))).toEqual([false, false, false, false]);
    expect(isCompact(8, 1100)).toBe(true);
    expect(prepaintAttrs(390, 0)).toEqual({ cols: 2, group: "none", compact: false });
    expect(prepaintAttrs(1280, 0)).toEqual({ cols: 6, group: "month", compact: false });
    expect(prepaintAttrs(1024, -1)).toEqual({ cols: 4, group: "none", compact: false });
  });
});

describe("buildDateSections", () => {
  const now = new Date("2026-07-28T10:00:00Z").getTime();

  it("returns [] for grouping none", () => {
    expect(buildDateSections([rel("A", "x", "2026-07-28")], "none", now)).toEqual([]);
  });

  it("groups by day and labels Today/Yesterday/formatDate", () => {
    const items = [
      rel("A", "a", "2026-07-28"), // Today
      rel("A", "b", "2026-07-28"), // same day → same section
      rel("B", "c", "2026-07-27"), // Yesterday
      rel("C", "d", "2026-07-20"), // formatted
    ];
    const out = buildDateSections(items, "day", now);
    expect(out).toHaveLength(3);
    expect(out[0].label).toBe("Today");
    expect(out[0].items).toHaveLength(2);
    expect(out[1].label).toBe("Yesterday");
    expect(out[2].label).toBe("Jul 20, 2026");
    // from indexes preserved
    expect(out[0].from).toBe(0);
    expect(out[1].from).toBe(2);
    expect(out[2].from).toBe(3);
  });

  it("groups by month", () => {
    const items = [
      rel("A", "a", "2026-07-10"),
      rel("A", "b", "2026-07-20"),
      rel("B", "c", "2026-06-05"),
    ];
    const out = buildDateSections(items, "month", now);
    expect(out).toHaveLength(2);
    expect(out[0].label).toBe("July 2026");
    expect(out[0].items).toHaveLength(2);
    expect(out[1].label).toBe("June 2026");
  });

  it("groups by year", () => {
    const items = [rel("A", "a", "2026-03-01"), rel("B", "b", "2025-11-09")];
    const out = buildDateSections(items, "year", now);
    expect(out).toHaveLength(2);
    expect(out[0].label).toBe("2026");
    expect(out[1].label).toBe("2025");
  });

  it("treats 1900-prefixed and empty dates as undated", () => {
    const items = [
      rel("A", "a", "2026-07-28"),
      { ...rel("B", "b", "1900-01-01") },
      { ...rel("C", "c", "") },
    ];
    const out = buildDateSections(items, "year", now);
    expect(out).toHaveLength(2);
    expect(out[1].key).toBe("undated");
    expect(out[1].label).toBe("Release date unknown");
    expect(out[1].items).toHaveLength(2);
  });
});

describe("buildAllSectionHeaders — every level, for one flat grid", () => {
  const now = new Date("2026-07-28T10:00:00Z").getTime();
  /** No merging: every date opens its own section. */
  const EACH = { day: 1, month: 1, year: 1 };

  it("puts a header of each level before the first item of each bucket, year → month → day", () => {
    const items = [
      rel("A", "a", "2026-07-28"),
      rel("A", "b", "2026-07-28"),
      rel("B", "c", "2026-07-27"),
      rel("C", "d", "2026-06-30"),
      rel("D", "e", "2025-12-31"),
    ];
    const hs = buildAllSectionHeaders(items, EACH);
    expect(hs.map((h) => [h.level, h.key, h.beforeIndex, h.count])).toEqual([
      ["year", "2026", 0, 4],
      ["month", "2026-07", 0, 3],
      ["day", "2026-07-28", 0, 2],
      ["day", "2026-07-27", 2, 1],
      ["month", "2026-06", 3, 1],
      ["day", "2026-06-30", 3, 1],
      ["year", "2025", 4, 1],
      ["month", "2025-12", 4, 1],
      ["day", "2025-12-31", 4, 1],
    ]);
  });

  it("labels days with the absolute date (the client swaps in Today/Yesterday after mount)", () => {
    const items = [rel("A", "a", "2026-07-28"), rel("B", "b", "2026-07-27"), rel("C", "c", "2026-07-20")];
    const days = buildAllSectionHeaders(items, EACH).filter((h) => h.level === "day");
    expect(days.map((h) => h.label)).toEqual(["Jul 28, 2026", "Jul 27, 2026", "Jul 20, 2026"]);
    const months = buildAllSectionHeaders(items, EACH).filter((h) => h.level === "month");
    expect(months.map((h) => h.label)).toEqual(["July 2026"]);
  });

  it("agrees with buildDateSections on every level's buckets", () => {
    const items = [
      rel("A", "a", "2026-07-28"),
      rel("B", "b", "2026-07-10"),
      rel("C", "c", "2026-03-01"),
      rel("D", "d", "1900-01-01"),
      rel("E", "e", ""),
    ];
    for (const level of ["day", "month", "year"] as const) {
      const hs = buildAllSectionHeaders(items, EACH).filter((h) => h.level === level);
      const ss = buildDateSections(items, level, now);
      expect(hs.map((h) => [h.key, h.beforeIndex, h.count])).toEqual(ss.map((s) => [s.key, s.from, s.items.length]));
    }
  });

  it("undated records share one 'Release date unknown' bucket", () => {
    const hs = buildAllSectionHeaders([rel("A", "a", "1900-01-01"), rel("B", "b", "")]);
    expect(hs).toHaveLength(3);
    expect(hs.every((h) => h.key === "undated" && h.label === "Release date unknown" && h.count === 2)).toBe(true);
  });

  it("is [] for no records", () => {
    expect(buildAllSectionHeaders([])).toEqual([]);
  });

  it("a sparse date joins the section before it, which is then named as a range", () => {
    const items = [
      rel("A", "a", "2026-07-28"),
      rel("B", "b", "2026-06-10"),
      rel("C", "c", "2025-11-02"),
      rel("D", "d", "2025-10-01"),
    ];
    const months = buildAllSectionHeaders(items, { ...EACH, month: 3 }).filter((h) => h.level === "month");
    expect(months.map((h) => [h.label, h.beforeIndex, h.count, h.range])).toEqual([
      ["November 2025 – July 2026", 0, 3, true],
      ["October 2025", 3, 1, false],
    ]);
  });

  it("a section that is full enough closes at the next date, never inside one", () => {
    const items = [..."abcd"].map((t) => rel("A", t, "2026-07-28")).concat(rel("B", "e", "2026-07-27"));
    const days = buildAllSectionHeaders(items, { ...EACH, day: 3 }).filter((h) => h.level === "day");
    expect(days.map((h) => [h.beforeIndex, h.count])).toEqual([[0, 4], [4, 1]]);
  });

  it("given the columns, a section runs on to the end of its last row, so none leaves a hole", () => {
    const items = Array.from({ length: 80 }, (_, i) => rel("A", `r${i}`, `20${String(24 - Math.floor(i / 9)).padStart(2, "0")}-${String(12 - Math.floor((i % 9) / 2)).padStart(2, "0")}-01`));
    const hs = buildAllSectionHeaders(items, SECTION_MIN, SECTION_ROW);
    for (const level of ["day", "month", "year"] as const) {
      const own = hs.filter((h) => h.level === level);
      expect(own.length).toBeGreaterThan(2);
      // The first of each is two by two: three places more than its count.
      for (const h of own.slice(0, -1)) expect((h.count + 3) % SECTION_ROW[level]).toBe(0);
      expect(own.reduce((n, h) => n + h.count, 0)).toBe(80);
      expect(new Set(own.map((h) => h.key)).size).toBe(own.length);
    }
  });

  it("one date alone is never cut in two, however many rows it fills", () => {
    const items = Array.from({ length: 40 }, (_, i) => rel("A", `r${i}`, "2026-07-28"));
    const days = buildAllSectionHeaders(items, SECTION_MIN, SECTION_ROW).filter((h) => h.level === "day");
    expect(days.map((h) => h.count)).toEqual([40]);
  });

  it("undated records never join a dated section", () => {
    const hs = buildAllSectionHeaders([rel("A", "a", "2026-07-28"), rel("B", "b", "")]);
    expect(hs.filter((h) => h.level === "month").map((h) => h.label)).toEqual(["July 2026", "Release date unknown"]);
  });

  it("range labels say each part once", () => {
    expect(rangeLabel("2024-11-22", "2024-08-01", "month")).toBe("August – November 2024");
    expect(rangeLabel("2024-02-01", "2023-08-01", "month")).toBe("August 2023 – February 2024");
    expect(rangeLabel("2024-12-20", "2024-12-12", "day")).toBe("Dec 12 – Dec 20, 2024");
    expect(rangeLabel("2023-02-01", "2019-08-01", "year")).toBe("2019 – 2023");
    expect(rangeLabel("2024-11-22", "2024-11-01", "month")).toBe("November 2024");
  });
});

describe("relativeDayLabel — the client's Today/Yesterday", () => {
  const now = new Date(2026, 6, 28, 10).getTime(); // local time: the viewer's day
  it("Today, Yesterday, or null", () => {
    expect(relativeDayLabel("2026-07-28", now)).toBe("Today");
    expect(relativeDayLabel("2026-07-27", now)).toBe("Yesterday");
    expect(relativeDayLabel("2026-07-26", now)).toBeNull();
  });
});
