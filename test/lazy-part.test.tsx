import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyPanel, lostWords } from "@/lib/lazyPanel";

/**
 * A chunk that doesn't arrive. next/dynamic throws it while rendering, and the
 * level meter in the player bar (which sits outside every error boundary) took
 * the whole site to its error page when the connection dropped after a load.
 */
const Meter = ({ bars }: { bars: number }) => <p>meter {bars}</p>;
const chunkError = () => Promise.reject(new Error("ChunkLoadError"));
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

afterEach(() => {
  cleanup();
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
});

describe("a part that arrives late", () => {
  it("shows what stands in for it, then itself with its props", async () => {
    const Late = lazyPanel(() => Promise.resolve(Meter), { loading: () => <p>wait</p> });
    render(<Late bars={5} />);
    expect(screen.getByText("wait")).toBeInTheDocument();
    await settle();
    expect(screen.getByText("meter 5")).toBeInTheDocument();
  });

  it("never throws into the page when it doesn't arrive", async () => {
    const Late = lazyPanel<{ bars: number }>(chunkError, { waits: [0, 0] });
    render(
      <main>
        the rest <Late bars={5} />
      </main>
    );
    await settle();
    await settle();
    expect(screen.getByRole("main")).toHaveTextContent("the rest");
  });

  it("says so and can be asked again, where there is somewhere to say it", async () => {
    const load = vi.fn<() => Promise<typeof Meter>>().mockImplementationOnce(chunkError).mockResolvedValue(Meter);
    const Late = lazyPanel(load, { waits: [], lost: ({ retry }) => <button onClick={retry}>again</button> });
    render(<Late bars={3} />);
    await settle();
    fireEvent.click(screen.getByText("again"));
    await settle();
    expect(screen.getByText("meter 3")).toBeInTheDocument();
  });

  it("comes by itself when the connection does", async () => {
    const load = vi.fn<() => Promise<typeof Meter>>().mockImplementationOnce(chunkError).mockResolvedValue(Meter);
    const Late = lazyPanel(load, { waits: [] });
    render(<Late bars={4} />);
    await settle();
    expect(screen.queryByText("meter 4")).toBeNull();
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(screen.getByText("meter 4")).toBeInTheDocument();
  });

  it("doesn't sit out its wait once the connection is back", async () => {
    const load = vi.fn<() => Promise<typeof Meter>>().mockImplementationOnce(chunkError).mockResolvedValue(Meter);
    const Late = lazyPanel(load, { waits: [60_000] });
    render(<Late bars={2} />);
    await settle();
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(screen.getByText("meter 2")).toBeInTheDocument();
  });

  it("is there at once the next time it is drawn, and forgets a failure from last time", async () => {
    const load = vi.fn<() => Promise<typeof Meter>>().mockImplementationOnce(chunkError).mockResolvedValue(Meter);
    const Late = lazyPanel(load, { waits: [] });
    render(<Late bars={1} />);
    await settle();
    cleanup();
    render(<Late bars={1} />);
    await settle();
    expect(screen.getByText("meter 1")).toBeInTheDocument();
    cleanup();
    render(<Late bars={9} />);
    expect(screen.getByText("meter 9")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("says whether it is the connection", () => {
    expect(lostWords()).toMatch(/didn’t load/);
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    expect(lostWords()).toMatch(/offline/);
  });
});
