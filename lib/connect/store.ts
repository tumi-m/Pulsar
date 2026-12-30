"use client";

/**
 * Which service, if any, Pulsar plays whole songs from.
 *
 * This is all the player needs up front, so it is all that ships with the page;
 * the services themselves (./engines) load the first time one is used.
 */

import { useSyncExternalStore } from "react";

export type ServiceId = "spotify" | "apple_music" | "youtube_music";

export interface ServiceInfo {
  id: ServiceId;
  label: string;
}
export const SERVICES: readonly ServiceInfo[] = [
  { id: "spotify", label: "Spotify" },
  { id: "apple_music", label: "Apple Music" },
  { id: "youtube_music", label: "YouTube Music" },
];
export const serviceLabel = (id: ServiceId) => SERVICES.find((s) => s.id === id)!.label;
export const isService = (v: unknown): v is ServiceId => SERVICES.some((s) => s.id === v);

export type ConnectStatus = "off" | "connecting" | "on";
export interface ConnectState {
  service: ServiceId | null;
  status: ConnectStatus;
  /** Why the last attempt to connect, or to play, didn't work. */
  problem: string | null;
}

const KEY = "pulsar_listen_with";
const OFF: ConnectState = { service: null, status: "off", problem: null };
let state: ConnectState = OFF;
let read = false;
const listeners = new Set<() => void>();

function current(): ConnectState {
  if (!read && typeof window !== "undefined") {
    read = true;
    try {
      const saved = localStorage.getItem(KEY);
      if (isService(saved)) state = { service: saved, status: "on", problem: null };
    } catch {
      /* not remembered; nothing is connected */
    }
  }
  return state;
}

export function setConnect(next: Partial<ConnectState>) {
  const merged = { ...current(), ...next };
  if (merged.service === state.service && merged.status === state.status && merged.problem === state.problem) return;
  state = merged;
  try {
    if (state.service && state.status === "on") localStorage.setItem(KEY, state.service);
    else if (!state.service) localStorage.removeItem(KEY);
  } catch {
    /* for this visit only, then */
  }
  listeners.forEach((fn) => fn());
}

/** The service to play from, once it is really connected. */
export const listeningWith = (): ServiceId | null => {
  const s = current();
  return s.status === "on" ? s.service : null;
};

/** Sign-ins, playlists made and exports waiting, wherever they are kept (lib/dsp/shared); and MusicKit's own. */
const THEIRS = /^pulsar_(dsp|oauth|spotify|tidal|youtube)_|^music\./;

/**
 * Take every streaming account off this browser. Signing out of Pulsar used to
 * leave them: whoever used it next heard the last one's Spotify, saw their
 * playlists, and exported into them.
 */
export function leaveServices() {
  if (current().service) {
    setConnect(OFF);
    void import("./index").then((m) => m.disconnect()).catch(() => {});
  }
  try {
    const { MusicKit } = window as { MusicKit?: { getInstance?(): { unauthorize?(): Promise<void> } | undefined } };
    void MusicKit?.getInstance?.()?.unauthorize?.()?.catch(() => {});
  } catch {
    /* it wasn't started */
  }
  // One at a time: a browser can refuse either, and putting a shelf away mustn't fail for it.
  for (const which of ["localStorage", "sessionStorage"] as const) {
    try {
      const store = globalThis[which];
      for (const key of Object.keys(store)) if (THEIRS.test(key)) store.removeItem(key);
    } catch {
      /* nothing can have been kept in it */
    }
  }
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
export const useConnect = (): ConnectState => useSyncExternalStore(subscribe, current, () => OFF);

/** Tests only. */
export function _resetConnect() {
  state = OFF;
  read = false;
  listeners.clear();
}
