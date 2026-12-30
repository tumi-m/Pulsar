import { takeBackCrate } from "../collection";
import { request } from "../events";
import type { Deed } from "./talk";

/** Undo what it made. The crate goes, unless they have put records of their own in it. */
export function takeBack({ act }: Deed) {
  if (act.kind !== "crate" || !act.crateId) return;
  const left = takeBackCrate(act.crateId, act.records);
  if (left) request("pulsar-toast", `Its records are out. ${left === 1 ? "The one" : `The ${left}`} you put in yourself ${left === 1 ? "is" : "are"} still there.`);
}
