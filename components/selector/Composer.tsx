"use client";

import { ArrowUp, ImagePlus, Shovel, Square, X } from "lucide-react";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { shrink } from "@/lib/dig/picture";
import type { DigCan } from "@/lib/dig/types";

export interface ComposerHandle {
  /** Open the camera roll. */
  pick(): void;
  /** Take a picture that was dropped or pasted somewhere else in the panel. */
  take(file: Blob): void;
}

/**
 * Where a question is written: words, a picture, or both. "Dig deeper" asks it
 * to think first and look up more. While it is answering, Send is Stop, and
 * the next question can be written meanwhile.
 */
export function Composer({
  ref,
  can,
  busy = false,
  placeholder,
  autoFocus = false,
  onSend,
  onStop,
}: {
  ref?: Ref<ComposerHandle>;
  can: DigCan | null;
  busy?: boolean;
  placeholder: string;
  autoFocus?: boolean;
  onSend: (text: string, o: { picture?: string; deep: boolean }) => void;
  onStop?: () => void;
}) {
  const [text, setText] = useState("");
  const [picture, setPicture] = useState<string | null>(null);
  const [trouble, setTrouble] = useState("");
  const [deep, setDeep] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  // Enter sends where there is a keyboard; on a phone it is a new line.

  const take = useCallback(async (blob: Blob) => {
    setTrouble("");
    const small = await shrink(blob);
    if (!small) return setTrouble("That picture couldn’t be opened. Try a JPEG or a PNG.");
    setPicture(small);
    field.current?.focus({ preventScroll: true });
  }, []);
  useImperativeHandle(ref, () => ({ pick: () => file.current?.click(), take: (f) => void take(f) }), [take]);

  // It grows with what is written, up to five lines.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [text]);

  const ready = Boolean(text.trim() || picture);
  const send = () => {
    if (!ready || busy) return;
    onSend(text.trim(), { deep, ...(picture ? { picture } : {}) });
    setText("");
    setPicture(null);
  };

  return (
    <form
      className="dig-write well"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {picture && (
        <div className="dig-held">
          {/* eslint-disable-next-line @next/next/no-img-element -- a data: address, already small */}
          <img src={picture} alt="The picture you’re sending" />
          <p>It goes to {can?.name ?? "the model"} to be looked at, and isn’t kept.</p>
          <button type="button" className="panel-key" aria-label="Take the picture away" onClick={() => setPicture(null)}>
            <X size={18} aria-hidden />
          </button>
        </div>
      )}
      {trouble && (
        <p role="alert" className="px-3 pt-2 text-[14px] text-peach">
          {trouble}
        </p>
      )}
      <textarea
        ref={field}
        {...(autoFocus ? { "data-dialog-autofocus": "" } : {})}
        value={text}
        rows={1}
        maxLength={1000}
        aria-label="Describe what you want to hear"
        placeholder={picture ? "Say something about it, or just send it" : placeholder}
        enterKeyHint="send"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        onPaste={(e) => {
          const pasted = can?.picture ? [...e.clipboardData.files].find((f) => f.type.startsWith("image/")) : undefined;
          if (!pasted) return;
          e.preventDefault();
          void take(pasted);
        }}
      />
      <div className="dig-keys">
        {can?.picture && (
          <>
            <input
              ref={file}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                e.target.value = "";
                if (chosen) void take(chosen);
              }}
            />
            <button type="button" className="panel-key" aria-label="Show it a picture" title="Show it a picture" onClick={() => file.current?.click()}>
              <ImagePlus size={20} strokeWidth={1.8} aria-hidden />
            </button>
          </>
        )}
        {can?.deep && (
          <button type="button" className="pick h-10 px-3.5 text-[14px]" aria-pressed={deep} title="Thinks it over first and looks up more. Takes longer." onClick={() => setDeep((d) => !d)}>
            <Shovel size={16} strokeWidth={1.8} aria-hidden />
            Dig deeper
          </button>
        )}
        <span className="flex-1" />
        {busy ? (
          <button type="button" className="play-key press-key flex h-11 w-11 flex-none items-center justify-center" aria-label="Stop" onClick={onStop}>
            <Square size={14} fill="currentColor" aria-hidden />
          </button>
        ) : (
          <button type="submit" disabled={!ready} aria-label="Send" className="play-key press-key flex h-11 w-11 flex-none items-center justify-center disabled:opacity-40">
            <ArrowUp size={19} strokeWidth={2.4} aria-hidden />
          </button>
        )}
      </div>
    </form>
  );
}
