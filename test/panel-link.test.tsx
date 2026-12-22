import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { useBackClose } from "@/lib/useBackClose";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
import { PanelLink } from "@/components/ui/PanelLink";

function Panel() {
  const [open, setOpen] = useState(true);
  useBackClose(open, () => setOpen(false));
  return open ? <PanelLink href="/listen" onLeave={() => setOpen(false)}>Go</PanelLink> : <p>shut</p>;
}
beforeEach(() => push.mockClear());

it("shuts the panel, waits for its step back, and only then goes", async () => {
  render(<Panel />);
  const order: string[] = [];
  window.addEventListener("popstate", () => order.push("back"), { once: true });
  push.mockImplementation(() => order.push("go"));
  fireEvent.click(screen.getByRole("link", { name: "Go" }));
  expect(screen.getByText("shut")).toBeTruthy();
  expect(push).not.toHaveBeenCalled();
  await act(() => new Promise((r) => setTimeout(r, 300)));
  expect(order).toEqual(["back", "go"]);
  expect(push).toHaveBeenCalledExactlyOnceWith("/listen");
});

it("leaves a new tab to the browser, and the panel open", () => {
  render(<Panel />);
  const link = screen.getByRole("link", { name: "Go" });
  link.addEventListener("click", (e) => e.preventDefault());
  fireEvent.click(link, { metaKey: true });
  expect(screen.getByRole("link", { name: "Go" })).toBeTruthy();
  expect(push).not.toHaveBeenCalled();
});
