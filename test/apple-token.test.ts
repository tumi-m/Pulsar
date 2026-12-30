import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The pass Pulsar signs for Apple Music. The key it is signed with stays on the server. */
const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
const ask = async (ip = "203.0.113.9") => (await import("@/app/api/apple-token/route")).GET(new NextRequest("https://pulsar.example/api/apple-token", { headers: { "x-forwarded-for": ip } }));
const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllEnvs());

describe("/api/apple-token", () => {
  const set = (key: string) => {
    vi.stubEnv("APPLE_TEAM_ID", "TEAM123456");
    vi.stubEnv("APPLE_KEY_ID", "KEY1234567");
    vi.stubEnv("APPLE_PRIVATE_KEY", key);
  };

  it.each([
    ["with its line ends", pem],
    ["with them written out, the way a dashboard keeps it", pem.replace(/\n/g, "\\n")],
  ])("signs one Apple will take, from a key %s", async (_, key) => {
    set(key);
    const res = await ask();
    const { token } = await res.json();
    const [head, body, signature] = token.split(".");
    expect(read(head)).toEqual({ alg: "ES256", kid: "KEY1234567", typ: "JWT" });
    const { iss, iat, exp } = read(body);
    expect(iss).toBe("TEAM123456");
    // Longer than a tab is left open, and well inside Apple's six months.
    expect(exp - iat).toBeGreaterThan(3 * 86_400);
    expect(exp - iat).toBeLessThan(180 * 86_400);
    expect(crypto.verify("sha256", Buffer.from(`${head}.${body}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
    expect(res.headers.get("cache-control")).toMatch(/private/);
  });

  it("says it isn't set up, or that it couldn't sign, and never anything of the key", async () => {
    expect((await ask()).status).toBe(404);
    set("-----BEGIN PRIVATE KEY-----\nnot-a-key-at-all\n-----END PRIVATE KEY-----");
    const res = await ask();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toMatch(/not-a-key/);
  });

  it("isn't a tap left running", async () => {
    set(pem);
    const all = [];
    for (let i = 0; i < 12; i++) all.push((await ask("203.0.113.77")).status);
    expect(all.filter((s) => s === 200)).toHaveLength(10);
    expect(all.at(-1)).toBe(429);
    expect((await ask("203.0.113.78")).status).toBe(200);
  });
});
