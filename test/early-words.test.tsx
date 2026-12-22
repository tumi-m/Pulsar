import { act, cleanup } from "@testing-library/react";
import { useRef, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { useEarlyWords } from "@/lib/useEarlyWords";

function Box() {
  const [q, setQ] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEarlyWords(field, setQ);
  return (
    <>
      <input ref={field} value={q} onChange={(e) => setQ(e.target.value)} />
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

  it("are nothing when nothing was typed", async () => {
    expect((await wake("")).querySelector("p")!.textContent).toBe("nothing yet");
  });
});
