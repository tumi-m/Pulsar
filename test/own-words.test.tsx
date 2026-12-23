import { act, cleanup, fireEvent } from "@testing-library/react";
import { useRef, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { useOwnWords } from "@/lib/useOwnWords";

function Box() {
  const [q, setQ] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const words = useOwnWords(field, q, setQ);
  return (
    <>
      <input ref={field} {...words} />
      <button onClick={() => setQ("")}>Clear</button>
      <p>{q || "nothing yet"}</p>
    </>
  );
}

describe("words typed before the page is live", () => {
  afterEach(cleanup);
  const wake = async (typed: string) => {
    const root = document.createElement("div");
    document.body.append(root);
    root.innerHTML = renderToString(<Box />);
    root.querySelector("input")!.value = typed;
    await act(async () => void hydrateRoot(root, <Box />));
    return root;
  };

  it("are searched for once it is", async () => {
    const root = await wake("stronger");
    expect(root.querySelector("p")!.textContent).toBe("stronger");
    expect(root.querySelector("input")!.value).toBe("stronger");
  });

  it("are followed from then on, and go when they are cleared", async () => {
    const root = await wake("str");
    const box = root.querySelector("input")!;
    const page = () => root.querySelector("p")!.textContent;
    fireEvent.input(box, { target: { value: "stro" } });
    fireEvent.input(box, { target: { value: "stron" } });
    expect([box.value, page()]).toEqual(["stron", "stron"]);
    fireEvent.click(root.querySelector("button")!);
    expect([box.value, page()]).toEqual(["", "nothing yet"]);
    fireEvent.input(box, { target: { value: "s" } });
    expect([box.value, page()]).toEqual(["s", "s"]);
    fireEvent.click(root.querySelector("button")!);
    expect(box.value).toBe("");
  });

  it("aren't put back to what they were by a page that is a letter behind", async () => {
    const root = await wake("");
    const box = root.querySelector("input")!;
    await act(async () => {
      for (const value of ["R", "Ra", "Rad"]) {
        fireEvent.input(box, { target: { value } });
        expect(box.value).toBe(value);
      }
    });
    expect([box.value, root.querySelector("p")!.textContent]).toEqual(["Rad", "Rad"]);
  });

  it("are nothing when nothing was typed", async () => {
    expect((await wake("")).querySelector("p")!.textContent).toBe("nothing yet");
  });
});
