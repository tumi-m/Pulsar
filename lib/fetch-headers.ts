/**
 * fetch, with a limit on how long the answer takes to begin and none on how
 * long it takes to arrive. `AbortSignal.timeout` covers both: a preview being
 * passed on to a slow phone was cut off partway, at the twelfth second.
 */
export async function fetchBegun(url: string, ms: number, init: RequestInit = {}): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new DOMException("No answer in time", "TimeoutError")), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}
