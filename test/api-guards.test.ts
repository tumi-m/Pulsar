import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

/**
 * A credentialed route the audit found unguarded, exercised through its real
 * handler rather than a mirrored helper.
 */

beforeEach(() => {
  vi.resetModules(); // fresh in-memory rate-limit buckets per test
  vi.restoreAllMocks();
});

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7", ...headers },
  });
}

describe("/api/youtube-token only exchanges for this site", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_CLIENT_ID", "cid");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  });

  it("refuses a redirect URI that isn't this origin, without calling Google", async () => {
    const google = vi.spyOn(globalThis, "fetch");
    const { POST } = await import("@/app/api/youtube-token/route");
    const res = await POST(
      post("https://pulsar.example/api/youtube-token", {
        code: "c",
        verifier: "v",
        redirectUri: "https://attacker.example/",
      })
    );
    expect(res.status).toBe(400);
    expect(google).not.toHaveBeenCalled();
  });

  it("refuses a cross-site browser request even with a matching URI", async () => {
    const google = vi.spyOn(globalThis, "fetch");
    const { POST } = await import("@/app/api/youtube-token/route");
    const res = await POST(
      post(
        "https://pulsar.example/api/youtube-token",
        { code: "c", verifier: "v", redirectUri: "https://pulsar.example/" },
        { origin: "https://attacker.example" }
      )
    );
    expect(res.status).toBe(400);
    expect(google).not.toHaveBeenCalled();
  });

  it("still exchanges the site's own request", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 })
    );
    const { POST } = await import("@/app/api/youtube-token/route");
    const res = await POST(
      post(
        "https://pulsar.example/api/youtube-token",
        { code: "c", verifier: "v", redirectUri: "https://pulsar.example/" },
        { origin: "https://pulsar.example" }
      )
    );
    expect(res.status).toBe(200);
    expect((await res.json()).access_token).toBe("tok");
  });
});
