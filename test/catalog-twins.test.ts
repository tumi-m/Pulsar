import { describe, expect, it } from "vitest";
import { CATALOG, keptId } from "@/lib/catalog";
import { recordKey } from "@/lib/identity";

describe("the shop's own records", () => {
  it("has each one once, and a link to the other copy still finds it", () => {
    const keys = CATALOG.map((r) => recordKey(r.artist, r.title));
    expect(new Set(keys).size).toBe(keys.length);
    expect(CATALOG.find((r) => r.id === keptId("exp3-012"))?.title).toBe("Super Fly");
    expect(keptId("exp-036")).toBe("exp-036");
  });
});
