import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { clientKey, household, rateLimit } from "@/lib/rate-limit";

describe("rateLimit", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("allows hits under the limit", () => {
    for (let i = 0; i < 5; i++) {
      expect(rateLimit("k1", { limit: 5, windowMs: 60_000 }).ok).toBe(true);
    }
  });

  it("rejects the hit after the limit is reached", () => {
    const key = "k2";
    for (let i = 0; i < 3; i++) rateLimit(key, { limit: 3, windowMs: 60_000 });
    const blocked = rateLimit(key, { limit: 3, windowMs: 60_000 });
    expect(blocked.ok).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfter).toBeGreaterThan(0);
  });

  it("recovers as hits age out of the sliding window", () => {
    const key = "k3";
    rateLimit(key, { limit: 2, windowMs: 60_000 });
    rateLimit(key, { limit: 2, windowMs: 60_000 });
    expect(rateLimit(key, { limit: 2, windowMs: 60_000 }).ok).toBe(false);

    // Advance 61s — both hits have slid out of the window.
    vi.advanceTimersByTime(61_000);
    expect(rateLimit(key, { limit: 2, windowMs: 60_000 }).ok).toBe(true);
  });

  it("keeps keys isolated", () => {
    for (let i = 0; i < 3; i++) rateLimit("a", { limit: 3, windowMs: 60_000 });
    expect(rateLimit("b", { limit: 3, windowMs: 60_000 }).ok).toBe(true);
  });

  it("retryAfter reflects the oldest hit's remaining lifetime", () => {
    const key = "k4";
    rateLimit(key, { limit: 1, windowMs: 30_000 });
    vi.advanceTimersByTime(10_000);
    const blocked = rateLimit(key, { limit: 1, windowMs: 30_000 });
    expect(blocked.ok).toBe(false);
    // Oldest hit is 10s old in a 30s window → ~20s left.
    expect(blocked.retryAfter).toBe(20);
  });

  it("namespaces by route name", () => {
    rateLimit("ask:1.2.3.4", { limit: 1, windowMs: 60_000 });
    expect(rateLimit("chain:1.2.3.4", { limit: 1, windowMs: 60_000 }).ok).toBe(true);
    expect(rateLimit("ask:1.2.3.4", { limit: 1, windowMs: 60_000 }).ok).toBe(false);
  });

  it("gives back one request at a time, so the wait is for the next and not for all of them", () => {
    const by = { limit: 6, windowMs: 60_000 };
    for (let i = 0; i < 6; i++) expect(rateLimit("k5", by).remaining).toBe(5 - i);
    expect(rateLimit("k5", by)).toEqual({ ok: false, remaining: 0, retryAfter: 10 });
    vi.advanceTimersByTime(10_000);
    expect(rateLimit("k5", by).ok).toBe(true);
    expect(rateLimit("k5", by).ok).toBe(false);
  });

  it("isn't pushed further off by being asked while it is refusing", () => {
    const by = { limit: 1, windowMs: 30_000 };
    rateLimit("k6", by);
    for (let i = 0; i < 100; i++) rateLimit("k6", by);
    vi.advanceTimersByTime(30_000);
    expect(rateLimit("k6", by).ok).toBe(true);
  });

  it("remembers a day's limit through a quiet night, and through a crowd", () => {
    const by = { limit: 1, windowMs: 86_400_000 };
    rateLimit("k7", by);
    vi.advanceTimersByTime(8 * 3_600_000);
    for (let i = 0; i < 15_000; i++) rateLimit(`crowd-${i}`, { limit: 5, windowMs: 60_000 });
    expect(rateLimit("k7", by).ok).toBe(false);
  });

  it("costs the same however many are asking", () => {
    vi.useRealTimers();
    const t = performance.now();
    for (let i = 0; i < 200_000; i++) rateLimit(`flood-${i}`, { limit: 5, windowMs: 60_000 });
    // It went through every one it knew each time somebody asked: hours of it.
    expect(performance.now() - t).toBeLessThan(2_000);
  });
});

describe("who is asking", () => {
  const from = (headers: Record<string, string>) => clientKey(new NextRequest("https://x.example/", { headers }));

  it("is a household, not each of the addresses its line comes with", () => {
    expect(household("2001:db8:1:2:aaaa::1")).toBe(household("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff"));
    expect(household("2001:db8:1:2::1")).not.toBe(household("2001:db8:1:3::1"));
    expect(household("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(household("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(household("203.0.113.9")).toBe("203.0.113.9");
  });

  it("is whoever the host says, and everybody alike with no host in front", () => {
    expect(from({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" })).toBe("203.0.113.9");
    expect(from({ "x-real-ip": "203.0.113.8" })).toBe("203.0.113.8");
    expect(from({})).toBe("local");
  });
});
