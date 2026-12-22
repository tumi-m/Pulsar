"use client";

import { useSyncExternalStore } from "react";
import { getPlaylist } from "./collection";

const subscribe = (cb: () => void) => {
  window.addEventListener("pulsar-collection-change", cb);
  return () => window.removeEventListener("pulsar-collection-change", cb);
};
const snapshot = () => getPlaylist().length;
const none = () => 0;

/** Records in the default crate, live. 0 on the server and while hydrating. */
export function useCrateCount(): number {
  return useSyncExternalStore(subscribe, snapshot, none);
}
