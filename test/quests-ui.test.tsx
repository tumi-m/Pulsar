import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emit, on, request } from "@/lib/events";
import { _resetQuestStore, addQuest, getQuestState, recordQuestEvent } from "@/lib/quests/store";
import type { Quest } from "@/lib/quests/types";
import type { Release } from "@/lib/types";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/" }));
vi.mock("@/lib/sfx", () => ({ playSfx: vi.fn() }));
const playFrom = vi.fn();
vi.mock("@/components/player/PlayerProvider", () => ({ usePlayerActions: () => ({ playFrom, toggle: vi.fn() }) }));
vi.mock("@/components/TapeLoader", () => ({ TapeLoader: () => null }));

import { Quests } from "@/components/quests/Quests";
import { QuestTracker } from "@/components/quests/QuestTracker";

const rel = (artist: string, title: string) =>
  ({ id: `${artist}-${title}`, artist, title, type: "album", artwork_url: "", release_date: "1998-01-01", genre: "house", tags: [], mood: null, created_at: "", curator_note: null }) as unknown as Release;
const dummy = rel("Portishead", "Dummy");
const untrue = rel("Burial", "Untrue");
const third = rel("Portishead", "Third");

const quest = (id = "p-1", extra: Partial<Quest> = {}): Quest => ({
  version: 1,
  id,
  kind: "personal",
  source: "ai",
  title: "Low End <b>Theory</b>",
  blurb: "Three rooms, one bassline.",
  badge: { name: "Bassline", accent: "vu" },
  createdAt: new Date().toISOString(),
  steps: [
    { id: "s1", kind: "listen", label: "Play Dummy", hint: "Start with side B", release: dummy },
    { id: "s2", kind: "crate", label: "Crate Untrue", release: untrue },
    { id: "s3", kind: "listen", label: "Play Third", release: third },
  ],
  ...extra,
});

const openPanel = async () => {
  render(<><QuestTracker /><Quests /></>);
  act(() => request("pulsar-open-quests"));
  return screen.findByRole("dialog", { name: "Quests" });
};

beforeEach(() => {
  localStorage.clear();
  _resetQuestStore();
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("QuestTracker", () => {
  it("is absent with no quest, and counts steps with one", () => {
    const { container } = render(<QuestTracker />);
    expect(container).toBeEmptyDOMElement();
    act(() => void addQuest(quest()));
    expect(screen.getByRole("button", { name: /0 of 3 steps done/ })).toBeInTheDocument();
    act(() => void recordQuestEvent({ type: "crate", release: untrue }));
    expect(screen.getByRole("button", { name: /1 of 3 steps done/ })).toHaveTextContent("1/3");
  });
});

describe("the quests panel", () => {
  it("shows the quest as text, whatever the model wrote", async () => {
    addQuest(quest());
    const panel = await openPanel();
    expect(within(panel).getByRole("heading", { name: "Low End <b>Theory</b>" })).toBeInTheDocument();
    expect(panel.querySelector("b")).toBeNull();
    expect(within(panel).getByText("Written by DeepSeek")).toBeInTheDocument();
  });

  it("plays a listen step with the quest's other unheard records behind it", async () => {
    addQuest(quest());
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Play: Play Third" }));
    expect(playFrom).toHaveBeenCalledWith(expect.objectContaining({ source: "quest", mode: "cont", items: [dummy, third] }), 1);
  });

  it("closes, then opens the record a crate step names", async () => {
    addQuest(quest());
    const opened = vi.fn();
    const off = on("pulsar-open-release", opened);
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Open: Crate Untrue" }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith(untrue));
    off();
  });

  it("gives the hint written with the step when the quest master is away", async () => {
    addQuest(quest());
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Hint for step 1" }));
    expect(await within(panel).findByText("Start with side B")).toBeInTheDocument();
  });

  it("asks before dropping a quest", async () => {
    addQuest(quest());
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Give up this quest" }));
    expect(getQuestState().active).toHaveLength(1);
    fireEvent.click(within(panel).getByRole("button", { name: "Give up and lose the progress?" }));
    expect(getQuestState().active).toHaveLength(0);
  });

  it("holds a finished quest as a card until it goes on the shelf", async () => {
    addQuest(quest());
    const panel = await openPanel();
    act(() => {
      recordQuestEvent({ type: "listen", release: dummy });
      recordQuestEvent({ type: "crate", release: untrue });
      recordQuestEvent({ type: "listen", release: third });
    });
    expect(within(panel).getByText("Quest complete")).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("button", { name: "Put it on the shelf" }));
    expect(within(panel).queryByRole("article")).toBeNull();
    expect(within(panel).getByText("1 quest finished")).toBeInTheDocument();
    expect(within(panel).getByTitle(/^Bassline:/)).toBeInTheDocument();
  });

  it("digs up a quest, and says so when it can't", async () => {
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Dig up a quest" }));
    expect(await within(panel).findByText(/Check your connection/)).toBeInTheDocument();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ quest: quest("p-2") }))));
    fireEvent.click(within(panel).getByRole("button", { name: "Try again" }));
    expect(await within(panel).findByRole("article")).toBeInTheDocument();
    expect(getQuestState().active.map((q) => q.id)).toEqual(["p-2"]);
  });

  it("can be cancelled while digging", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((_: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise((_, no) => signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
    }));
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Dig up a quest" }));
    fireEvent.click(await within(panel).findByRole("button", { name: "Cancel" }));
    expect(signal?.aborted).toBe(true);
    expect(within(panel).getByRole("button", { name: "Dig up a quest" })).toBeInTheDocument();
  });
});

describe("the step-done strip", () => {
  it("says a step is done anywhere, and opens the panel", async () => {
    addQuest(quest());
    render(<Quests />);
    act(() => void recordQuestEvent({ type: "crate", release: untrue }));
    const strip = await screen.findByRole("button", { name: /1\/3: Crate Untrue/ });
    await act(async () => fireEvent.click(strip));
    expect(await screen.findByRole("dialog", { name: "Quests" })).toBeInTheDocument();
  });

  it("stays quiet for progress that came from another device", async () => {
    addQuest(quest());
    render(<Quests />);
    const anHourAgo = new Date(Date.now() - 3_600_000);
    act(() => void recordQuestEvent({ type: "crate", release: untrue }, anHourAgo));
    expect(screen.queryByRole("button", { name: /Crate Untrue/ })).toBeNull();
    act(() => emit("pulsar-quest-complete", { questId: "gone", title: "Another" }));
  });
});
