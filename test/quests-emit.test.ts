import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, useEffect } from "react";
import { on, type PulsarEventName } from "@/lib/events";
import {
  createCrate,
  getCrates,
  mergeCollections,
  toggleFavorite,
  toggleInCrate,
  togglePlaylist,
} from "@/lib/collection";
import {
  LISTEN_AFTER_S,
  PlayerProvider,
  takeCountedListen,
  usePlayer,
  type PendingListen,
} from "@/components/player/PlayerProvider";
import { _resetQuestStore, addQuest, getQuestState, startQuestTracking } from "@/lib/quests/store";
import type { Quest } from "@/lib/quests/types";
import { SamplePage } from "@/components/SamplePage";
import { ExportSheet } from "@/components/ExportSheet";
import { FloatingDock } from "@/components/FloatingDock";
import { ExportCenter } from "@/components/export/ExportCenter";
import { emit } from "@/lib/events";
import type { BuildResult } from "@/lib/dsp";
import type { Release } from "@/lib/types";

/**
 * The quest engine only hears what the app says happened, so each emit site
 * must say it exactly once per real act — and never for something the
 * listener didn't do (a removal, a sync merge, a re-render).
 */

const shareCrateCard = vi.hoisted(() => vi.fn());
vi.mock("@/lib/cards/client", () => ({
  shareCrateCard,
  CardError: class CardError extends Error {
    name = "CardError";
  },
}));

// The services, as far as the dock and the sheet can see them: which are
// "live" (build a playlist on the account) and what a build returns. Nothing
// here reaches a real service.
const dsp = vi.hoisted(() => ({ live: new Set<string>(), exportCrate: vi.fn() }));
vi.mock("@/lib/dsp", () => ({
  ensureDspConfig: async () => {},
  handleDspRedirect: async () => null,
  prepareAppleMusic: () => {},
  disconnectProvider: async () => {},
  providerConfigured: (key: string) => dsp.live.has(key),
  providerMissing: () => [],
  madePlaylist: () => null,
  exportCrate: dsp.exportCrate,
}));

const r = (id: string, artist = `Artist ${id}`, title = `Title ${id}`): Release =>
  ({
    id,
    artist,
    title,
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

/** Record every payload of one bus event. */
function hear(name: PulsarEventName) {
  const got: unknown[] = [];
  const off = on(name, ((d: unknown) => got.push(d)) as never);
  offs.push(off);
  return got;
}
let offs: (() => void)[] = [];

beforeEach(() => {
  localStorage.clear();
  offs = [];
});
afterEach(() => {
  offs.forEach((off) => off());
  cleanup(); // unmount while the media stubs are still in place
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("lib/collection", () => {
  it("toggleInCrate announces an add, not a removal", () => {
    const added = hear("pulsar-crate-added");
    const id = getCrates()[0].id;
    expect(toggleInCrate(id, r("1"))).toBe(true);
    expect(added).toEqual([r("1")]);
    expect(toggleInCrate(id, r("1"))).toBe(false);
    expect(added).toHaveLength(1);
  });

  it("toggleFavorite announces a favourite, not an un-favourite", () => {
    const faved = hear("pulsar-favorited");
    const added = hear("pulsar-crate-added");
    expect(toggleFavorite(r("1"))).toBe(true);
    expect(faved).toEqual([r("1")]);
    expect(toggleFavorite(r("1"))).toBe(false);
    expect(faved).toHaveLength(1);
    expect(added).toEqual([]);
  });

  it("the one-tap add and the Selector's crate-all (togglePlaylist) announce once per record", () => {
    const added = hear("pulsar-crate-added");
    togglePlaylist(r("1"));
    togglePlaylist(r("2"));
    expect(added).toEqual([r("1"), r("2")]);
  });

  it("togglePlaylist with no crates left makes one and still announces once", () => {
    localStorage.setItem("pulsar_crates_v2", "[]");
    const added = hear("pulsar-crate-added");
    expect(togglePlaylist(r("1"))).toBe(true);
    expect(added).toHaveLength(1);
  });

  it("the picker's new crate + first record announces the record once (creating the crate is silent)", () => {
    const added = hear("pulsar-crate-added");
    const c = createCrate("Digging");
    expect(added).toEqual([]);
    toggleInCrate(c.id, r("1"));
    expect(added).toEqual([r("1")]);
  });

  it("the sign-in merge announces nothing", () => {
    const added = hear("pulsar-crate-added");
    const faved = hear("pulsar-favorited");
    const merged = mergeCollections(
      { favorites: [r("1")], crates: [{ id: "a", name: "A", releases: [r("1")] }] },
      { favorites: [r("2")], crates: [{ id: "b", name: "A", releases: [r("3")] }, { id: "c", name: "C", releases: [r("4")] }] }
    );
    // SyncBridge's writeLocal: straight into storage, never through a toggle.
    localStorage.setItem("pulsar_favorites_v1", JSON.stringify(merged.favorites));
    localStorage.setItem("pulsar_crates_v2", JSON.stringify(merged.crates));
    window.dispatchEvent(new CustomEvent("pulsar-collection-change"));
    expect(merged.crates[0].releases).toHaveLength(2);
    expect(added).toEqual([]);
    expect(faved).toEqual([]);
  });

  it("a save that never landed (storage blocked) announces nothing", () => {
    const id = getCrates()[0].id;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    const added = hear("pulsar-crate-added");
    const faved = hear("pulsar-favorited");
    toggleInCrate(id, r("1"));
    toggleFavorite(r("1"));
    expect(added).toEqual([]);
    expect(faved).toEqual([]);
  });
});

describe("PlayerProvider: a counted listen", () => {
  it("takeCountedListen announces the pending record once, at the threshold", () => {
    const heard = hear("pulsar-listen-counted");
    const pending = { current: { played: r("1"), record: r("1") } as PendingListen | null };
    expect(takeCountedListen(pending, 0)).toBeNull();
    expect(takeCountedListen(pending, LISTEN_AFTER_S - 0.5)).toBeNull();
    expect(takeCountedListen(pending, Number.NaN)).toBeNull();
    expect(heard).toEqual([]);
    expect(takeCountedListen(pending, LISTEN_AFTER_S)).toEqual(r("1"));
    expect(pending.current).toBeNull();
    expect(takeCountedListen(pending, LISTEN_AFTER_S + 3)).toBeNull();
    expect(heard).toEqual([r("1")]);
    expect(takeCountedListen({ current: null }, 30)).toBeNull();
    expect(heard).toHaveLength(1);
  });

  it("a track counts for quests as its record; the listen history still gets the track", () => {
    const heard = hear("pulsar-listen-counted");
    const album = r("a", "Massive Attack", "Mezzanine");
    const track = { ...album, id: "a#3", title: "Teardrop" };
    expect(takeCountedListen({ current: { played: track, record: album } }, 6)).toEqual(track);
    expect(heard).toEqual([album]);
    // No record known: the history still counts it, the quest bus hears nothing.
    expect(takeCountedListen({ current: { played: track, record: null } }, 6)).toEqual(track);
    expect(heard).toEqual([album]);
  });

  describe("in the provider, for a listener who isn't signed in", () => {
    let audio: HTMLAudioElement | null = null;
    const RealAudio = window.Audio;
    beforeEach(() => {
      (window as unknown as { Audio: unknown }).Audio = function () {
        audio = document.createElement("audio");
        return audio;
      };
      vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
      vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
      vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
    });
    afterEach(() => {
      (window as unknown as { Audio: unknown }).Audio = RealAudio;
    });

    const tick = async (t: number) => {
      Object.defineProperty(audio!, "currentTime", { value: t, configurable: true });
      await act(async () => {
        audio!.dispatchEvent(new Event("timeupdate"));
      });
    };

    it("emits exactly once per counted listen, through ticks and loops", async () => {
      const heard = hear("pulsar-listen-counted");
      const ref: { current: ReturnType<typeof usePlayer> | null } = { current: null };
      function Capture() {
        const p = usePlayer();
        useEffect(() => {
          ref.current = p;
        });
        return null;
      }
      render(createElement(PlayerProvider, null, createElement(Capture)));
      await act(async () => {});

      await act(async () => ref.current!.playDirect(r("1"), "https://audio.example/1.m4a"));
      for (const t of [1, 3, 4.9]) await tick(t);
      expect(heard).toEqual([]);
      for (const t of [5.1, 6, 12, 0.2, 5.5, 29]) await tick(t); // a looping preview comes round again
      expect(heard).toEqual([r("1")]);

      await act(async () => ref.current!.playDirect(r("2"), "https://audio.example/2.m4a"));
      await tick(2);
      expect(heard).toHaveLength(1);
      await tick(5);
      await tick(6);
      expect(heard).toEqual([r("1"), r("2")]);
    });

    it("tracks of one album are one record, and it's that album's listen", async () => {
      // Exactly what a tracklist row plays (ReleaseDetail's trackDisplay).
      const album = { ...r("catalog-042", "Massive Attack", "Mezzanine"), release_date: "1998-04-20" };
      const track = (n: number, title: string): Release => ({ ...album, id: `${album.id}#${n}`, title });
      const tracks = [track(1, "Angel"), track(2, "Risingson"), track(3, "Teardrop")];
      const quest: Quest = {
        version: 1,
        id: "p-90s",
        kind: "personal",
        source: "template",
        title: "Nineties",
        blurb: "",
        badge: { name: "b", accent: "tps" },
        createdAt: "2026-12-15T00:00:00.000Z",
        steps: [
          { id: "s1", kind: "listen_matching", label: "Play 3 from the 90s", filter: { decade: 1990 }, count: 3 },
          { id: "s2", kind: "listen", label: "Play Mezzanine", release: album },
          { id: "s3", kind: "export", label: "Export a crate" },
        ],
      };
      const ref: { current: ReturnType<typeof usePlayer> | null } = { current: null };
      function Capture() {
        const p = usePlayer();
        useEffect(() => {
          ref.current = p;
        });
        return null;
      }
      _resetQuestStore();
      const stop = startQuestTracking();
      try {
        addQuest(quest);
        const heard = hear("pulsar-listen-counted");
        render(createElement(PlayerProvider, null, createElement(Capture)));
        await act(async () => {});

        // A caller that names the record: every track is a listen of the album.
        for (const t of tracks) {
          await act(async () => ref.current!.playDirect(t, `https://audio.example/${t.id}.m4a`, album));
          await tick(6);
        }
        expect(heard).toEqual([album, album, album]);
        let steps = getQuestState().progress["p-90s"].steps;
        expect(steps.s1).toMatchObject({ count: 1, done: false, seen: ["massiveattack::mezzanine"] });
        expect(steps.s2.done).toBe(true);

        // A caller that doesn't: a track is never mistaken for a record of its own.
        for (const t of tracks) {
          await act(async () => ref.current!.playDirect(t, `https://audio.example/${t.id}.m4a`));
          await tick(6);
        }
        expect(heard).toHaveLength(3);
        steps = getQuestState().progress["p-90s"].steps;
        expect(steps.s1.count).toBe(1);
      } finally {
        stop();
        _resetQuestStore();
      }
    });
  });
});

describe("SamplePage: a breakdown shown", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ videoId: null }), { status: 200 }))
    );
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  });
  // Its cards' mini players read the shared player, as they do in the app.
  const page = (props: Parameters<typeof SamplePage>[0]) =>
    createElement(PlayerProvider, null, createElement(SamplePage, props));

  it("announces the subject on open and on each new subject, not on re-renders", async () => {
    const heard = hear("pulsar-samples-viewed");
    const props = (artist: string, title: string) => ({
      subject: { artist, title, artwork_url: "https://img.example/a.jpg" },
      samples: [],
      onClose: () => {},
    });
    const { rerender, unmount } = render(page(props("Kanye West", "Stronger")));
    await act(async () => {});
    expect(heard).toEqual([{ artist: "Kanye West", title: "Stronger" }]);

    // A fresh subject object for the same song (a parent re-render) is not a new view.
    rerender(page(props("Kanye West", "Stronger")));
    await act(async () => {});
    expect(heard).toHaveLength(1);

    rerender(page(props("Daft Punk", "Harder, Better, Faster, Stronger")));
    await act(async () => {});
    expect(heard).toEqual([
      { artist: "Kanye West", title: "Stronger" },
      { artist: "Daft Punk", title: "Harder, Better, Faster, Stronger" },
    ]);
    unmount();
  });

  it("announces nothing while closed", async () => {
    const heard = hear("pulsar-samples-viewed");
    render(page({ subject: null, samples: [], onClose: () => {} }));
    await act(async () => {});
    expect(heard).toEqual([]);
  });
});

describe("ExportSheet: the share card", () => {
  const sheet = () => render(createElement(ExportSheet, { crateName: "Digging", records: [r("1"), r("2")] }));

  it.each(["shared", "downloaded"])("a card %s is an export", async (outcome) => {
    shareCrateCard.mockResolvedValueOnce(outcome);
    const heard = hear("pulsar-export-done");
    sheet();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /share card/i }));
    });
    await act(async () => {});
    expect(heard).toEqual([{ provider: "share-card", count: 2 }]);
  });

  it("backing out of the share sheet is not", async () => {
    shareCrateCard.mockResolvedValueOnce("cancelled");
    const heard = hear("pulsar-export-done");
    sheet();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /share card/i }));
    });
    await act(async () => {});
    expect(heard).toEqual([]);
  });
});

describe("A crate exported", () => {
  beforeEach(() => {
    dsp.live.clear();
    dsp.exportCrate.mockReset();
    localStorage.setItem(
      "pulsar_crates_v2",
      JSON.stringify([{ id: "default", name: "My Crate", releases: [r("1"), r("2")] }])
    );
    // A download is a blob URL on a clicked anchor; a service's playlists open
    // in a new tab. jsdom has neither, and neither matters here.
    URL.createObjectURL = () => "blob:csv";
    URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(window, "open").mockImplementation(() => null);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  });

  /** Mount the dock and open its crate's export sheet. */
  async function openExport() {
    render(
      createElement(PlayerProvider, null, createElement(FloatingDock, { onOpen: () => {} }), createElement(ExportCenter))
    );
    await act(async () => {});
    await act(async () => emit("pulsar-open-crate", "playlist"));
    // The panel primitives are a chunk of their own (lib/useSheetModule).
    await screen.findByRole("button", { name: /export 2 to a playlist/i });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /export 2 to a playlist/i }));
    });
  }

  it("the sheet's CSV key is one export", async () => {
    const heard = hear("pulsar-export-done");
    await openExport();
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: /save as csv/i }));
    });
    await screen.findByText(/^Saved/);
    expect(heard).toEqual([{ provider: "csv", count: 2 }]);
  });

  it("the CSV holds the songs of an album, not the album's name", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        new Response(JSON.stringify({ tracks: url.includes("Title%201") ? [{ title: "One" }, { title: "Two" }] : [] }))
      )
    );
    let saved: Blob | null = null;
    URL.createObjectURL = (b) => ((saved = b as Blob), "blob:csv");
    await openExport();
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: /save as csv/i }));
    });
    await screen.findByText(/^Saved/);
    const text = await new Promise<string>((done) => {
      const fr = new FileReader();
      fr.onload = () => done(String(fr.result));
      fr.readAsText(saved!);
    });
    expect(text.split("\r\n")).toEqual([
      "Title,Artist,Album",
      '"One","Artist 1","Title 1"',
      '"Two","Artist 1","Title 1"',
      '"Title 2","Artist 2","Title 2"',
    ]);
  });

  it("says which services need the CSV", async () => {
    dsp.live.add("spotify");
    await openExport();
    expect(await screen.findByText(/For Apple Music, Tidal, SoundCloud, YouTube Music and Boomplay/)).toBeInTheDocument();
  });

  it("a playlist built on a service is one export, named after the service", async () => {
    dsp.live.add("spotify");
    const result: BuildResult = {
      provider: "spotify",
      url: "https://open.spotify.example/playlist/1",
      name: "My Crate",
      addedReleases: 2,
      totalReleases: 2,
      trackCount: 14,
    };
    dsp.exportCrate.mockResolvedValueOnce(result);
    const heard = hear("pulsar-export-done");
    await openExport();
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: /^spotify/i }));
    });
    await act(async () => {});
    expect(dsp.exportCrate).toHaveBeenCalledTimes(1);
    expect(heard).toEqual([{ provider: "spotify", count: 2 }]);
  });

  it("a build that fails is no export", async () => {
    dsp.live.add("spotify");
    dsp.exportCrate.mockRejectedValueOnce(new Error("Spotify said no"));
    const heard = hear("pulsar-export-done");
    await openExport();
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: /^spotify/i }));
    });
    await act(async () => {});
    expect(dsp.exportCrate).toHaveBeenCalledTimes(1);
    expect(heard).toEqual([]);
  });
});
