import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, act, cleanup } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { Profiler } from "react";
import type { Release } from "@/lib/types";

/**
 * useCollectionState is a per-id external store (docs/redesign.md §7.1 W1-3).
 * Before it, one favourite tap re-rendered every tile on the grid (111 in the
 * audit) because every subscriber was woken by every change. The budget is
 * "≤ 2 card renders per favourite"; a favourite touches one id, so exactly one
 * of 60 mounted tiles may render.
 *
 * The hook and the collection are re-imported per test so the store's
 * module-level listener map starts empty.
 */
type Hook = typeof import("@/lib/useCollectionState");
type Coll = typeof import("@/lib/collection");

async function load(): Promise<{ hook: Hook; coll: Coll }> {
  vi.resetModules();
  const hook = await import("@/lib/useCollectionState");
  const coll = await import("@/lib/collection");
  return { hook, coll };
}

const rel = (id: string): Release =>
  ({
    id,
    artist: `Artist ${id}`,
    title: `Title ${id}`,
    type: "album",
    artwork_url: "",
    release_date: "2026-01-01",
    genre: null,
    tags: [],
    mood: null,
    spotify: null,
    apple_music: null,
    tidal: null,
    soundcloud: null,
    youtube_music: null,
    boomplay: null,
    created_at: "2026-01-01T00:00:00Z",
    curator_note: null,
  }) as Release;

const IDS = Array.from({ length: 60 }, (_, i) => `r${i}`);

/**
 * 60 tiles, each inside its own <Profiler>, so `renders[id]` counts the
 * commits React actually made for that tile. The parent never re-renders.
 */
function mountGrid(useState: Hook["useCollectionState"], ids = IDS) {
  const renders: Record<string, number> = {};
  const onRender = (id: string) => {
    renders[id] = (renders[id] ?? 0) + 1;
  };
  function Tile({ id }: { id: string }) {
    const { fav, inList } = useState(id);
    return (
      <span data-testid={id}>
        {fav ? "F" : "-"}
        {inList ? "C" : "-"}
      </span>
    );
  }
  const utils = render(
    <div>
      {ids.map((id) => (
        <Profiler key={id} id={id} onRender={onRender}>
          <Tile id={id} />
        </Profiler>
      ))}
    </div>
  );
  const snapshot = () => ({ ...renders });
  const diff = (before: Record<string, number>) =>
    ids.filter((id) => (renders[id] ?? 0) !== (before[id] ?? 0));
  return { ...utils, renders, snapshot, diff };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useCollectionState notifies only the ids that changed", () => {
  it("a favourite change re-renders 1 subscriber out of 60", async () => {
    const { hook, coll } = await load();
    const grid = mountGrid(hook.useCollectionState);
    const before = grid.snapshot();

    act(() => {
      coll.toggleFavorite(rel("r17"));
    });

    expect(grid.diff(before)).toEqual(["r17"]);
    expect(grid.getByTestId("r17").textContent).toBe("F-");
    expect(grid.getByTestId("r16").textContent).toBe("--");

    // …and un-favouriting is the same single render.
    const mid = grid.snapshot();
    act(() => {
      coll.toggleFavorite(rel("r17"));
    });
    expect(grid.diff(mid)).toEqual(["r17"]);
    expect(grid.getByTestId("r17").textContent).toBe("--");
  });

  it("a crate add re-renders only that tile", async () => {
    const { hook, coll } = await load();
    const grid = mountGrid(hook.useCollectionState);
    const before = grid.snapshot();

    act(() => {
      coll.togglePlaylist(rel("r3"));
    });

    expect(grid.diff(before)).toEqual(["r3"]);
    expect(grid.getByTestId("r3").textContent).toBe("-C");
  });

  it("a change to a record that isn't on screen renders nothing", async () => {
    const { hook, coll } = await load();
    const grid = mountGrid(hook.useCollectionState);
    const before = grid.snapshot();

    act(() => {
      coll.toggleFavorite(rel("offscreen"));
      coll.createCrate("Empty"); // a change event with no membership change
    });

    expect(grid.diff(before)).toEqual([]);
  });

  it("several ids changing at once render exactly those ids", async () => {
    const { hook } = await load();
    const grid = mountGrid(hook.useCollectionState);
    const before = grid.snapshot();

    // The sign-in merge writes storage directly and fires one event.
    act(() => {
      localStorage.setItem("pulsar_favorites_v1", JSON.stringify([rel("r1"), rel("r40")]));
      localStorage.setItem(
        "pulsar_crates_v2",
        JSON.stringify([{ id: "default", name: "My Crate", releases: [rel("r40"), rel("r59")] }])
      );
      window.dispatchEvent(new CustomEvent("pulsar-collection-change"));
    });

    expect(grid.diff(before).sort()).toEqual(["r1", "r40", "r59"]);
    expect(grid.getByTestId("r40").textContent).toBe("FC");
  });

  it("two tiles for the same id both update", async () => {
    const { hook, coll } = await load();
    const grid = mountGrid(hook.useCollectionState, ["a", "b"]);
    const second = render(<SameId use={hook.useCollectionState} id="a" />);
    act(() => {
      coll.toggleFavorite(rel("a"));
    });
    expect(grid.getByTestId("a").textContent).toBe("F-");
    expect(second.getByTestId("same").textContent).toBe("F");
  });
});

function SameId({ use, id }: { use: Hook["useCollectionState"]; id: string }) {
  const { fav } = use(id);
  return <i data-testid="same">{fav ? "F" : "-"}</i>;
}

describe("one listener, and cheap reads", () => {
  it("60 hooks share one window listener, however often tiles come and go", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const { hook } = await load();
    const adds = () => add.mock.calls.filter((c) => c[0] === "pulsar-collection-change").length;

    const grid = mountGrid(hook.useCollectionState);
    expect(adds()).toBe(1);
    grid.unmount();
    mountGrid(hook.useCollectionState, IDS.slice(0, 30));
    mountGrid(hook.useCollectionState, IDS.slice(30));
    expect(adds()).toBe(1);
  });

  it("a change parses storage a constant number of times, not once per tile", async () => {
    const { hook, coll } = await load();
    mountGrid(hook.useCollectionState);
    const getItem = vi.spyOn(Storage.prototype, "getItem");

    act(() => {
      coll.toggleFavorite(rel("r9"));
    });

    // toggleFavorite reads the list once itself; the store re-reads the
    // favourites and the crates once each for all 60 tiles.
    expect(getItem.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("mounting 60 tiles reads storage a constant number of times", async () => {
    const { hook, coll } = await load();
    coll.toggleFavorite(rel("r2"));
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const grid = mountGrid(hook.useCollectionState);
    expect(getItem.mock.calls.length).toBeLessThanOrEqual(6);
    expect(grid.getByTestId("r2").textContent).toBe("F-");
  });
});

describe("first render and the server", () => {
  it("a tile mounted after a change reads the current state on its first render", async () => {
    const { hook, coll } = await load();
    coll.toggleFavorite(rel("late"));
    coll.togglePlaylist(rel("late"));
    const seen: string[] = [];
    function Late() {
      const { fav, inList } = hook.useCollectionState("late");
      seen.push(`${fav}/${inList}`);
      return null;
    }
    render(<Late />);
    expect(seen[0]).toBe("true/true");
  });

  it("stays in step after an id is dropped and mounted again", async () => {
    const { hook, coll } = await load();
    const first = mountGrid(hook.useCollectionState, ["x"]);
    first.unmount();
    // Changed while nothing tracks "x".
    coll.toggleFavorite(rel("x"));
    const again = mountGrid(hook.useCollectionState, ["x"]);
    expect(again.getByTestId("x").textContent).toBe("F-");
  });

  it("the server snapshot is 'neither', whatever storage holds", async () => {
    const { hook, coll } = await load();
    coll.toggleFavorite(rel("s1"));
    coll.togglePlaylist(rel("s1"));
    function Ssr() {
      const { fav, inList } = hook.useCollectionState("s1");
      return <b>{`${fav}/${inList}`}</b>;
    }
    expect(renderToString(<Ssr />)).toContain("false/false");
  });

  it("returns the same object while the membership is unchanged", async () => {
    const { hook, coll } = await load();
    const seen: object[] = [];
    function Keep({ n }: { n: number }) {
      seen.push(hook.useCollectionState("k"));
      return <i>{n}</i>;
    }
    const { rerender } = render(<Keep n={1} />);
    rerender(<Keep n={2} />);
    expect(seen[seen.length - 1]).toBe(seen[seen.length - 2]);
    act(() => {
      coll.toggleFavorite(rel("k"));
    });
    expect(seen[seen.length - 1]).not.toBe(seen[seen.length - 2]);
  });
});

describe("useCollectionMember", () => {
  it("is the same hook under the name the redesigned tiles use", async () => {
    const { hook } = await load();
    expect(hook.useCollectionMember).toBe(hook.useCollectionState);
  });
});
