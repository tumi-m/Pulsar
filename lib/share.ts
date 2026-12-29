import { releaseHref } from "./release-id";
import type { Release } from "./types";

/**
 * Pass a record on: the phone's own sheet, or the clipboard. It is the record's
 * page that goes, not the one they happen to be on, which was the home page
 * nearly every time. "copied" is for whoever asked to say; "no" is nothing
 * done, by them or by the browser.
 */
export async function shareRecord(r: Release): Promise<"shared" | "copied" | "no"> {
  const url = `${window.location.origin}${releaseHref(r)}`;
  try {
    if (navigator.share) {
      await navigator.share({ title: `${r.title} by ${r.artist}`, text: "Found on Pulsar", url });
      return "shared";
    }
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    return "no";
  }
}
