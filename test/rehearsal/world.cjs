// Loaded into the server before anything else: what it asks of the outside world goes to outside.ts, which is told who it was for.
const real = globalThis.fetch;
globalThis.fetch = function (input, init) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!/^https?:/.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)/.test(url)) return real(input, init);
  const headers = new Headers(init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined));
  headers.set("x-real-url", encodeURIComponent(url));
  const { next, cache, ...rest } = init ?? {};
  return real("http://127.0.0.1:11990/", { ...rest, method: init?.method ?? "GET", headers });
};
