import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServicesPanel } from "@/components/connect/ServicesPanel";
import { _resetConnect, setConnect } from "@/lib/connect/store";
import { request } from "@/lib/events";
import type { Release } from "@/lib/types";

/** "Listen with", opened by somebody who wants to hear a song. */
const it_ = vi.hoisted(() => ({ connect: vi.fn(), play: vi.fn(), lost: false }));
vi.mock("@/lib/connect", () => ({
  readiness: async () => {
    if (it_.lost) throw new Error("nobody answered");
    return Object.fromEntries(["spotify", "apple_music", "youtube_music"].map((id) => [id, { ok: true, missing: [] }]));
  },
  connect: it_.connect,
  playlists: async () => [],
}));
vi.mock("@/components/player/PlayerProvider", () => ({ usePlayerActions: () => ({ play: it_.play, playAt: () => false }) }));

const song = { id: "a", artist: "Air", title: "La Femme d’Argent", type: "single", tags: [] } as unknown as Release;
const settle = (ms = 0) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

describe("connecting a service to hear a song", () => {
  beforeEach(() => {
    localStorage.clear();
    _resetConnect();
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });
  const connectApple = async () => {
    render(<ServicesPanel />);
    await vi.waitFor(() => (request("pulsar-open-services", { play: song }), expect(screen.queryByRole("dialog")).not.toBeNull()));
    await settle();
    const row = screen.getByText("Apple Music").closest("li")!;
    await act(async () => row.querySelector("button")!.click());
    await settle();
  };

  it("plays it once it is connected", async () => {
    it_.connect.mockImplementation(async () => setConnect({ service: "apple_music", status: "on", problem: null }));
    await connectApple();
    expect(it_.play).toHaveBeenCalledWith(song);
  });

  it("doesn't say that a service isn't set up when nobody could be asked, and asks again", async () => {
    it_.lost = true;
    render(<ServicesPanel />);
    await vi.waitFor(() => (request("pulsar-open-services", {}), expect(screen.queryByRole("alert")).not.toBeNull()));
    expect(screen.getByRole("alert").textContent).toMatch(/^Couldn’t look up which services/);
    expect(screen.queryByText(/Not set up/)).toBeNull();
    it_.lost = false;
    await act(async () => screen.getByRole("button", { name: "Try again" }).click());
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Connect" })).toHaveLength(3);
  });

  it("stays and says why when it came to nothing", async () => {
    it_.connect.mockImplementation(async () => setConnect({ service: null, status: "off", problem: "Apple’s window was closed." }));
    await connectApple();
    expect(it_.play).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Apple’s window was closed.");
  });
});
