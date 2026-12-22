import { describe, expect, it } from "vitest";
import { dprCap, firstTier, slower } from "@/lib/three/quality";

describe("firstTier", () => {
  it("gives a desk the finish unless it is tiny", () => {
    expect(firstTier({ cores: 8, phone: false })).toBe("full");
    expect(firstTier({ cores: 2, phone: false })).toBe("lite");
    expect(firstTier({ phone: false })).toBe("full");
  });
  it("lets a 4-core phone through (Safari says 4) but not a weaker one", () => {
    expect(firstTier({ cores: 4, phone: true })).toBe("full");
    expect(firstTier({ cores: 2, phone: true })).toBe("lite");
    expect(firstTier({ cores: 8, memory: 2, phone: true })).toBe("lite");
  });
});

describe("dprCap", () => {
  it("never draws more than the screen has, and copes with nonsense", () => {
    expect(dprCap("full", 1)).toBe(1);
    expect(dprCap("full", 3)).toBe(1.75);
    expect(dprCap("lite", 3)).toBe(1.5);
    expect(dprCap("full", 0)).toBe(1);
  });
});

describe("slower", () => {
  it("gives up density, then the finish, then density again, and then stops", () => {
    const steps = [];
    let now: ReturnType<typeof slower> = { tier: "full", dpr: 1.75 };
    while ((now = slower(now!))) steps.push(`${now.tier} ${now.dpr}`);
    expect(steps).toEqual(["full 1", "lite 1", "lite 0.7"]);
  });
});
