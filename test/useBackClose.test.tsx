import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act, fireEvent } from "@testing-library/react";
import { useState } from "react";

/**
 * Stacked overlays must close one at a time. Before this, closing the inner one
 * with its ✕ closed the outer one too (the history.back() it issued reached the
 * outer overlay's popstate listener), and one Escape closed every open overlay.
 *
 * jsdom delivers popstate asynchronously after history.back(), like a browser,
 * so each step waits for it.
 */

async function load() {
  vi.resetModules();
  return (await import("@/lib/useBackClose")).useBackClose;
}

const tick = () => act(() => new Promise((r) => setTimeout(r, 20)));

function makeStack(useBackClose: (a: boolean, f: () => void) => void) {
  function Overlay({ name, open, onClose }: { name: string; open: boolean; onClose: () => void }) {
    useBackClose(open, onClose);
    return open ? <div data-testid={name}>{name}</div> : null;
  }
  return function Stack() {
    const [outer, setOuter] = useState(true);
    const [inner, setInner] = useState(true);
    return (
      <>
        <Overlay name="outer" open={outer} onClose={() => setOuter(false)} />
        <Overlay name="inner" open={inner} onClose={() => setInner(false)} />
        <button onClick={() => setInner(false)}>close inner</button>
      </>
    );
  };
}

beforeEach(() => {
  window.history.replaceState(null, "");
});

describe("useBackClose with stacked overlays", () => {
  it("closing the inner overlay with its button leaves the outer one open", async () => {
    const Stack = makeStack(await load());
    const { getByText, queryByTestId } = render(<Stack />);
    await tick();
    fireEvent.click(getByText("close inner"));
    await tick();
    expect(queryByTestId("inner")).toBeNull();
    expect(queryByTestId("outer")).not.toBeNull();
  });

  it("one Escape closes only the top overlay", async () => {
    const Stack = makeStack(await load());
    const { queryByTestId } = render(<Stack />);
    await tick();
    fireEvent.keyDown(window, { key: "Escape" });
    await tick();
    expect(queryByTestId("inner")).toBeNull();
    expect(queryByTestId("outer")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    await tick();
    expect(queryByTestId("outer")).toBeNull();
  });

  it("Back peels them off top-most first", async () => {
    const Stack = makeStack(await load());
    const { queryByTestId } = render(<Stack />);
    await tick();
    await act(async () => window.history.back());
    await tick();
    expect(queryByTestId("inner")).toBeNull();
    expect(queryByTestId("outer")).not.toBeNull();
  });
});

describe("one overlay opening as another shuts", () => {
  /** The crate, and a record opened from it. `wait` is how long the record takes to come. */
  async function swap(wait: number, address?: string) {
    const useBackClose = await load();
    function One({ name, open, onClose, at }: { name: string; open: boolean; onClose: () => void; at?: string }) {
      useBackClose(open, onClose, at);
      return open ? <div data-testid={name}>{name}</div> : null;
    }
    function Page() {
      const [open, setOpen] = useState<string | null>("crate");
      const go = () => {
        if (!wait) return setOpen("record");
        setOpen(null);
        setTimeout(() => setOpen("record"), wait);
      };
      return (
        <>
          <One name="crate" open={open === "crate"} onClose={() => setOpen(null)} at={address} />
          <One name="record" open={open === "record"} onClose={() => setOpen(null)} />
          <button onClick={go}>open it</button>
          <button onClick={() => setOpen(null)}>✕</button>
        </>
      );
    }
    window.history.replaceState({ page: true }, "", "/wall");
    const ui = render(<Page />);
    await tick();
    fireEvent.click(ui.getByText("open it"));
    await act(() => new Promise((r) => setTimeout(r, wait + 60)));
    expect(ui.queryByTestId("record")).not.toBeNull();
    return ui;
  }

  // 0: in the same moment. 1: while the first one's entry is on its way out.
  it.each([0, 1, 40])("has an entry of its own, so Back shuts it and stays on the page (%i ms)", async (wait) => {
    const { queryByTestId } = await swap(wait);
    expect(window.history.state?.pulsarOverlay).toBeGreaterThan(0);
    await act(async () => window.history.back());
    await tick();
    expect(queryByTestId("record")).toBeNull();
    expect(window.history.state).toEqual({ page: true });
  });
  it.each([0, 1, 40])("leaves nothing behind when it is shut by its key (%i ms)", async (wait) => {
    const { getByText } = await swap(wait);
    fireEvent.click(getByText("✕"));
    await tick();
    expect(window.history.state).toEqual({ page: true });
  });
  it("doesn't go by the address of the one before", async () => {
    await swap(0, "/wall?crate=1");
    expect(window.location.pathname + window.location.search).toBe("/wall");
  });
});
