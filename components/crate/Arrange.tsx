"use client";

import { ArrowDownAZ, CalendarArrowUp, GripVertical, Shuffle } from "lucide-react";
import { Reorder, useDragControls } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import { arranged, moved, type Order } from "@/lib/arrange";
import { arrangeCrate, getCrates } from "@/lib/collection";
import { request } from "@/lib/events";
import { SPRING, useReducedMotion } from "@/lib/motion";
import type { QueueInit } from "@/lib/queue";
import type { Release } from "@/lib/types";
import { Artwork } from "../Artwork";
import { usePlayerActions } from "../player/PlayerProvider";
import "./arrange.css";

const ids = (list: readonly Release[]) => list.map((r) => r.id).join();

const ORDERS: { id: Order; text: string; said: string; icon: typeof Shuffle }[] = [
  { id: "artist", text: "By artist", said: "Filed by artist.", icon: ArrowDownAZ },
  { id: "oldest", text: "Oldest first", said: "Oldest first.", icon: CalendarArrowUp },
  { id: "mixed", text: "Mix up", said: "Mixed up.", icon: Shuffle },
];

/**
 * A crate's running order, in somebody's hands: each record moves by its grip,
 * or with the arrow keys from there, and three orders can be had in one press.
 * It is what plays, what is exported and what the video counts through.
 */
export function Arrange({ crateId, items, queue }: { crateId: string; items: readonly Release[]; queue: QueueInit }) {
  const { keepOn } = usePlayerActions();
  const reduced = useReducedMotion();
  const [order, setOrder] = useState<Release[]>([...items]);
  const [said, setSaid] = useState("");
  // What is kept is the truth, whoever changed it: an undo, another tab.
  const [kept, setKept] = useState(items);
  if (kept !== items) {
    setKept(items);
    if (ids(items) !== ids(kept) && ids(items) !== ids(order)) setOrder([...items]);
  }
  const latest = useRef(order);
  useLayoutEffect(() => {
    latest.current = order;
  });

  const keep = (next: Release[]) => {
    const undo = arrangeCrate(crateId, next.map((r) => r.id));
    // If it is playing, what comes next is what is next in it now.
    keepOn({ ...queue, items: next }, "crate");
    return () => {
      undo();
      const back = getCrates().find((c) => c.id === crateId)?.releases;
      if (back) keepOn({ ...queue, items: back }, "crate");
    };
  };

  // Moving a row takes the focus off its grip, in every browser.
  const refocus = useRef<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    list.current?.querySelector<HTMLElement>(`[data-grip="${CSS.escape(refocus.current)}"]`)?.focus();
    refocus.current = null;
  }, [order]);
  const nudge = (r: Release, to: number) => {
    const from = order.findIndex((x) => x.id === r.id);
    const place = Math.max(0, Math.min(order.length - 1, to));
    if (place === from) return;
    const next = moved(order, from, place);
    refocus.current = r.id;
    setOrder(next);
    keep(next);
    setSaid(`${r.title}, ${place + 1} of ${order.length}`);
  };

  return (
    <div className="px-3.5 pb-6">
      <div className="scrollbar-none -mx-3.5 mb-2 flex gap-2 overflow-x-auto px-5 pb-1">
        {ORDERS.map(({ id, text, said: done, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              const next = arranged(order, id);
              setOrder(next);
              const undo = keep(next);
              request("pulsar-toast", { text: done, undo });
            }}
            className="deck-key press-key flex h-10 flex-shrink-0 items-center gap-2 px-3.5 text-[14px] font-medium"
          >
            <Icon size={16} aria-hidden />
            {text}
          </button>
        ))}
      </div>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
      <Reorder.Group ref={list} as="ul" axis="y" values={order} onReorder={setOrder} aria-label="Running order">
        {order.map((r, i) => (
          <Row key={r.id} release={r} at={i} still={!!reduced} onDrop={() => keep(latest.current)} onNudge={nudge} />
        ))}
      </Reorder.Group>
    </div>
  );
}

function Row({ release, at, still, onDrop, onNudge }: { release: Release; at: number; still: boolean; onDrop: () => void; onNudge: (r: Release, to: number) => void }) {
  const controls = useDragControls();
  const [held, setHeld] = useState(false);
  return (
    <Reorder.Item
      value={release}
      as="li"
      dragListener={false}
      dragControls={controls}
      dragMomentum={false}
      transition={still ? { duration: 0 } : SPRING}
      onDragStart={() => setHeld(true)}
      onDragEnd={() => {
        setHeld(false);
        onDrop();
      }}
      // A finger on a row scrolls the list, as anywhere; a mouse can take hold of all of it.
      onPointerDown={(e) => e.pointerType === "mouse" && e.button === 0 && controls.start(e)}
      data-held={held || undefined}
      className="crate-move"
    >
      <span className="w-7 flex-shrink-0 text-center text-[14px] tabular-nums text-ink/70" aria-hidden>
        {at + 1}
      </span>
      <span className="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded-[3px]">
        <Artwork src={release.artwork_url} artist={release.artist} title={release.title} genre={release.genre} sizes="48px" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium leading-snug">{release.title}</span>
        <span className="block truncate text-[13px] text-ink/70">{release.artist}</span>
      </span>
      <button
        type="button"
        data-grip={release.id}
        aria-label={`Move ${release.title}, ${at + 1}. Up and down arrows`}
        onPointerDown={(e) => {
          e.stopPropagation();
          controls.start(e);
        }}
        onKeyDown={(e) => {
          const to = e.key === "ArrowUp" ? at - 1 : e.key === "ArrowDown" ? at + 1 : e.key === "Home" ? 0 : e.key === "End" ? 9999 : null;
          if (to === null) return;
          e.preventDefault();
          e.stopPropagation();
          onNudge(release, to);
        }}
        className="crate-grip"
      >
        <GripVertical size={20} aria-hidden />
      </button>
    </Reorder.Item>
  );
}
