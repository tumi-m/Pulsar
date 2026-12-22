import { LARGEST_PICTURE } from "./types";

/**
 * A picture made small enough to send: turned the right way up, no longer than
 * 1,536 on a side (enough to read the spines on a shelf), and a JPEG, which
 * also leaves behind where and when it was taken.
 */
const LONGEST = 1536;

/** As a `data:` address, or null when it can't be opened. */
export async function shrink(file: Blob): Promise<string | null> {
  try {
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" });
    let k = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    for (const quality of [0.84, 0.7, 0.6]) {
      canvas.width = Math.max(1, Math.round(picture.width * k));
      canvas.height = Math.max(1, Math.round(picture.height * k));
      const g = canvas.getContext("2d");
      if (!g) return null;
      // Nothing behind a see-through one: JPEG would make it black.
      g.fillStyle = "#fff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/jpeg", quality);
      if (!url.startsWith("data:image/jpeg")) return null;
      if (url.length - url.indexOf(",") - 1 <= LARGEST_PICTURE) return url;
      k *= 0.8;
    }
    return null;
  } catch {
    return null;
  }
}
