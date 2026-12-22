import { describe, it, expect, vi } from "vitest";
import { loadWithRetry } from "@/lib/lazyPanel";

describe("loadWithRetry — a panel's chunk on a flaky network", () => {
  it("tries again until the chunk arrives", async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error("ChunkLoadError")).mockResolvedValueOnce("panel");
    await expect(loadWithRetry(load, "nothing", [0, 0])).resolves.toBe("panel");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("settles for the fallback instead of throwing into the page", async () => {
    const load = vi.fn(() => Promise.reject<string>(new Error("ChunkLoadError")));
    await expect(loadWithRetry(load, "nothing", [0, 0])).resolves.toBe("nothing");
    expect(load).toHaveBeenCalledTimes(3);
  });
});
