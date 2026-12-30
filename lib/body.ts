/**
 * What a visitor sent, if it is no bigger than it should be. Read as it comes
 * and dropped the moment it is too much: the length it declares is only what it
 * says. Null when it was too much; empty when there was nothing, or it was cut off.
 */
export async function readBody(req: Request, most: number): Promise<string | null> {
  if (Number(req.headers.get("content-length")) > most) return null;
  const reader = req.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > most) {
        await reader.cancel().catch(() => {});
        return null;
      }
      parts.push(value);
    }
  } catch {
    return "";
  }
  return Buffer.concat(parts).toString("utf8");
}

/** The same as JSON: undefined when it isn't any. */
export async function readJson(req: Request, most: number): Promise<{ tooMuch: boolean; body: unknown }> {
  const raw = await readBody(req, most);
  if (raw === null) return { tooMuch: true, body: undefined };
  try {
    return { tooMuch: false, body: JSON.parse(raw) };
  } catch {
    return { tooMuch: false, body: undefined };
  }
}
