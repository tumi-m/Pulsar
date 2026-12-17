import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { StrictMode } from "react";

/**
 * Overlays that don't move focus are invisible to anyone not using a mouse.
 * Measured on the built app before this hook existed: clicking Samples left
 * `document.activeElement` on the Samples button, so Tab walked the grid
 * underneath a panel covering it.
 *
 * The hook is re-imported per test because the open-dialog stack is
 * module-level — a leaked mount in one test would otherwise silence the next.
 */
async function loadHook() {
  vi.resetModules();
  return (await import("@/lib/useDialog")).useDialog;
}

type Mq = (q: string) => MediaQueryList;
function setViewport(desktop: boolean) {
  (window as unknown as { matchMedia: Mq }).matchMedia = ((q: string) => ({
    matches: desktop,
    media: q,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as Mq;
}

/** jsdom gives everything a zero box; the hook skips invisible controls. */
function makeVisible() {
  Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ width: 40, height: 40, top: 0, left: 0, right: 40, bottom: 40 }),
  });
}

function Panel({
  open,
  useDialog,
  modal,
}: {
  open: boolean;
  useDialog: typeof import("@/lib/useDialog").useDialog;
  modal?: boolean;
}) {
  const ref = useDialog<HTMLDivElement>(open, modal === undefined ? {} : { modal });
  if (!open) return null;
  return (
    <div ref={ref} role="dialog" data-testid="panel">
      <button>first</button>
      <button>middle</button>
      <button>last</button>
    </div>
  );
}

beforeEach(() => {
  setViewport(false);
  makeVisible();
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-overlay");
  vi.useRealTimers();
});

/** The hook focuses on the next frame; give it one. */
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

describe("useDialog moves focus into the panel", () => {
  it("focuses the first control when it opens", async () => {
    const useDialog = await loadHook();
    const { getByText } = render(<Panel open useDialog={useDialog} />);
    await frame();
    expect(document.activeElement).toBe(getByText("first"));
  });

  it("gives focus back to whatever opened it", async () => {
    const useDialog = await loadHook();
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();
    expect(document.activeElement).toBe(opener);

    const { rerender } = render(<Panel open useDialog={useDialog} />);
    await frame();
    expect(document.activeElement).not.toBe(opener);

    rerender(<Panel open={false} useDialog={useDialog} />);
    expect(document.activeElement).toBe(opener);
  });

  it("leaves focus alone if something else has deliberately claimed it", async () => {
    const useDialog = await loadHook();
    const opener = document.createElement("button");
    const elsewhere = document.createElement("button");
    document.body.append(opener, elsewhere);
    opener.focus();

    const { rerender } = render(<Panel open useDialog={useDialog} />);
    await frame();
    elsewhere.focus();
    rerender(<Panel open={false} useDialog={useDialog} />);
    expect(document.activeElement).toBe(elsewhere);
  });
});

describe("useDialog keeps Tab inside a modal overlay", () => {
  it("wraps from the last control back to the first", async () => {
    const useDialog = await loadHook();
    const { getByText } = render(<Panel open useDialog={useDialog} />);
    await frame();
    const last = getByText("last");
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(getByText("first"));
  });

  it("wraps backwards from the first to the last", async () => {
    const useDialog = await loadHook();
    const { getByText } = render(<Panel open useDialog={useDialog} />);
    await frame();
    getByText("first").focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(getByText("last"));
  });

  it("lets Tab leave a desktop side panel, where the grid is still usable", async () => {
    setViewport(true); // ≥1024px — same rule useScrollLock applies
    const useDialog = await loadHook();
    const { getByText } = render(<Panel open useDialog={useDialog} />);
    await frame();
    const last = getByText("last");
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    // Not trapped: the browser's own Tab handling takes it out of the panel.
    expect(document.activeElement).toBe(last);
  });

  it("still moves focus in on desktop — non-modal is not 'ignore me'", async () => {
    setViewport(true);
    const useDialog = await loadHook();
    const { getByText } = render(<Panel open useDialog={useDialog} />);
    await frame();
    expect(document.activeElement).toBe(getByText("first"));
  });
});

describe("useDialog handles stacked overlays", () => {
  it("only the innermost panel traps Tab", async () => {
    const useDialog = await loadHook();
    function Stack() {
      const outer = useDialog<HTMLDivElement>(true);
      const inner = useDialog<HTMLDivElement>(true);
      return (
        <>
          <div ref={outer} role="dialog">
            <button>outer-only</button>
          </div>
          <div ref={inner} role="dialog">
            <button>inner-first</button>
            <button>inner-last</button>
          </div>
        </>
      );
    }
    const { getByText } = render(<Stack />);
    await frame();
    getByText("inner-last").focus();
    fireEvent.keyDown(document, { key: "Tab" });
    // Wrapped within the inner panel, not into the outer one.
    expect(document.activeElement).toBe(getByText("inner-first"));
  });
});

describe("a panel can say where focus should land", () => {
  it("prefers the control marked data-dialog-autofocus", async () => {
    const useDialog = await loadHook();
    function WithInput() {
      const ref = useDialog<HTMLDivElement>(true);
      return (
        <div ref={ref} role="dialog">
          <button>close</button>
          <input data-dialog-autofocus placeholder="say something" />
        </div>
      );
    }
    const { getByPlaceholderText } = render(<WithInput />);
    await frame();
    expect(document.activeElement).toBe(getByPlaceholderText("say something"));
  });
});

describe("changing content re-enters focus without bouncing out", () => {
  it("moves to the new autofocus target and keeps the original opener", async () => {
    const useDialog = await loadHook();
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();

    function Panelled({ step, open }: { step: string; open: boolean }) {
      const ref = useDialog<HTMLDivElement>(open, { modal: true, focusKey: step });
      if (!open) return null;
      return (
        <div ref={ref} role="dialog">
          <button>close</button>
          {step === "chat" && <input data-dialog-autofocus placeholder="type here" />}
        </div>
      );
    }

    const { rerender, getByText, getByPlaceholderText } = render(
      <Panelled step="choose" open />
    );
    await frame();
    expect(document.activeElement).toBe(getByText("close"));

    rerender(<Panelled step="chat" open />);
    await frame();
    expect(document.activeElement).toBe(getByPlaceholderText("type here"));

    // Closing still returns to the button that opened it, not to anything
    // captured during the intermediate step.
    rerender(<Panelled step="chat" open={false} />);
    expect(document.activeElement).toBe(opener);
  });
});

/**
 * `html[data-overlay]` (docs/redesign.md §4.1, §6, §7.1 W1-3): while any
 * overlay is open, CSS pauses loops and fades the docked chrome with no React
 * render. It is a ref count across every open dialog, and it must clear on
 * every path that closes one — a flag left behind would keep the search and
 * the crate key faded out for the rest of the visit.
 */
describe("useDialog ref-counts html[data-overlay]", () => {
  const overlay = () => document.documentElement.hasAttribute("data-overlay");

  it("is set while a dialog is open and cleared when it closes", async () => {
    const useDialog = await loadHook();
    const { rerender } = render(<Panel open={false} useDialog={useDialog} />);
    expect(overlay()).toBe(false);
    rerender(<Panel open useDialog={useDialog} />);
    expect(overlay()).toBe(true);
    rerender(<Panel open={false} useDialog={useDialog} />);
    expect(overlay()).toBe(false);
  });

  it("stays set until the last of several stacked dialogs closes", async () => {
    const useDialog = await loadHook();
    const a = render(<Panel open useDialog={useDialog} />);
    const b = render(<Panel open useDialog={useDialog} />);
    const c = render(<Panel open useDialog={useDialog} />);
    expect(overlay()).toBe(true);
    b.rerender(<Panel open={false} useDialog={useDialog} />);
    expect(overlay()).toBe(true);
    a.unmount();
    expect(overlay()).toBe(true);
    c.unmount();
    expect(overlay()).toBe(false);
  });

  it("is cleared when an open dialog unmounts without closing first", async () => {
    const useDialog = await loadHook();
    const { unmount } = render(<Panel open useDialog={useDialog} />);
    expect(overlay()).toBe(true);
    unmount();
    expect(overlay()).toBe(false);
  });

  it("is cleared when an open dialog's parent unmounts it", async () => {
    const useDialog = await loadHook();
    function Host({ show }: { show: boolean }) {
      return show ? <Panel open useDialog={useDialog} /> : null;
    }
    const { rerender } = render(<Host show />);
    expect(overlay()).toBe(true);
    rerender(<Host show={false} />);
    expect(overlay()).toBe(false);
  });

  it("counts a dialog whose panel never attached a ref", async () => {
    // CrateVideoFrame and friends pass `open` before their content mounts;
    // the overlay is open as far as the page is concerned.
    const useDialog = await loadHook();
    function Bare({ open }: { open: boolean }) {
      useDialog<HTMLDivElement>(open);
      return null;
    }
    const { rerender } = render(<Bare open />);
    expect(overlay()).toBe(true);
    rerender(<Bare open={false} />);
    expect(overlay()).toBe(false);
  });

  it("counts non-modal desktop panels too", async () => {
    setViewport(true);
    const useDialog = await loadHook();
    const { unmount } = render(<Panel open useDialog={useDialog} modal={false} />);
    expect(overlay()).toBe(true);
    unmount();
    expect(overlay()).toBe(false);
  });

  it("does not flicker when the panel swaps content (focusKey) or modality", async () => {
    const useDialog = await loadHook();
    function Swapping({ step, modal }: { step: string; modal: boolean }) {
      const ref = useDialog<HTMLDivElement>(true, { modal, focusKey: step });
      return (
        <div ref={ref} role="dialog">
          <button>{step}</button>
        </div>
      );
    }
    const { rerender, unmount } = render(<Swapping step="choose" modal />);
    const html = document.documentElement;
    const observer = new MutationObserver(() => {});
    observer.observe(html, { attributes: true, attributeFilter: ["data-overlay"] });
    rerender(<Swapping step="chat" modal />);
    rerender(<Swapping step="chat" modal={false} />);
    expect(observer.takeRecords()).toHaveLength(0);
    expect(overlay()).toBe(true);
    unmount();
    observer.disconnect();
    expect(overlay()).toBe(false);
  });

  it("writes the attribute only on the first open and the last close", async () => {
    const useDialog = await loadHook();
    const html = document.documentElement;
    const observer = new MutationObserver(() => {});
    observer.observe(html, { attributes: true, attributeFilter: ["data-overlay"] });
    const a = render(<Panel open useDialog={useDialog} />);
    const b = render(<Panel open useDialog={useDialog} />);
    b.unmount();
    a.unmount();
    expect(observer.takeRecords()).toHaveLength(2); // set once, removed once
    observer.disconnect();
  });

  it("survives StrictMode's mount → unmount → mount with one count", async () => {
    const useDialog = await loadHook();
    const { rerender, unmount } = render(
      <StrictMode>
        <Panel open useDialog={useDialog} />
      </StrictMode>
    );
    expect(overlay()).toBe(true);
    rerender(
      <StrictMode>
        <Panel open={false} useDialog={useDialog} />
      </StrictMode>
    );
    expect(overlay()).toBe(false);
    unmount();
    expect(overlay()).toBe(false);
  });
});
