import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Release } from "@/lib/types";

const player = { playing: true, toggle: vi.fn() };
vi.mock("@/components/player/PlayerProvider", () => ({ usePlayer: () => player }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

import { VisualCanvas } from "@/components/VisualCanvas";

const rel = { id: "r1", artist: "Jamie xx", title: "In Colour" } as unknown as Release;

function stubFetch(body: unknown) {
  let resolve!: (v: unknown) => void;
  const pending = new Promise((r) => (resolve = r));
  vi.stubGlobal(
    "fetch",
    vi.fn(() => pending.then(() => ({ json: () => Promise.resolve(body) })))
  );
  return () => resolve(undefined);
}

describe("VisualCanvas video mode: preview pause", () => {
  beforeEach(() => {
    player.playing = true;
    player.toggle = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the preview playing while the video lookup is in flight", () => {
    stubFetch({ videoId: "abc" });
    render(<VisualCanvas release={rel} mode="video" />);
    expect(screen.getByText(/Finding music video/)).toBeTruthy();
    expect(player.toggle).not.toHaveBeenCalled();
  });

  it("pauses the preview once the video embed has loaded", async () => {
    const done = stubFetch({ videoId: "abc" });
    const { container } = render(<VisualCanvas release={rel} mode="video" />);
    done();
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    expect(player.toggle).not.toHaveBeenCalled();
    fireEvent.load(container.querySelector("iframe")!);
    expect(player.toggle).toHaveBeenCalledTimes(1);
  });

  it("never pauses when no video is found", async () => {
    const done = stubFetch({ videoId: null });
    render(<VisualCanvas release={rel} mode="video" />);
    done();
    await screen.findByText(/No music video found/);
    expect(player.toggle).not.toHaveBeenCalled();
  });

  it("does not resume a preview that was already paused", async () => {
    player.playing = false;
    const done = stubFetch({ videoId: "abc" });
    const { container } = render(<VisualCanvas release={rel} mode="video" />);
    done();
    await waitFor(() => expect(container.querySelector("iframe")).toBeTruthy());
    fireEvent.load(container.querySelector("iframe")!);
    expect(player.toggle).not.toHaveBeenCalled();
  });
});
