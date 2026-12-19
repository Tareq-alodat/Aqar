/**
 * Whether a POST is a plain browser form submission (JavaScript off, or a click before hydration) rather than a
 * React Router fetcher / data request. The browser sets `Sec-Fetch-*` itself (page scripts cannot): a navigation
 * says `Sec-Fetch-Mode: navigate` / `Sec-Fetch-Dest: document`, a `fetch()` says `cors` / `same-origin` and `empty`.
 * Without those headers (older browsers, scripts) an `Accept` that asks for HTML counts as a document; React Router's
 * fetch sends the default `Accept: *\/*`.
 */
export function isDocumentSubmission(request: Request): boolean {
  const dest = request.headers.get("Sec-Fetch-Dest");
  const mode = request.headers.get("Sec-Fetch-Mode");
  if (dest !== null || mode !== null) return dest === "document" || mode === "navigate";
  return /\btext\/html\b/.test(request.headers.get("Accept") ?? "");
}

/**
 * Where a plain form submission goes back to: the `Referer`'s path when it is one of our origins (the public origin,
 * or the request's `Origin`, which the CSRF origin check has already accepted), else `/`. Only the path, query and
 * hash are used; a path that a browser could read as another host (`//…`, `/\…`) or with control characters gives `/`.
 * (Not `safeNextPath`: that one refuses the login and register pages, where the theme toggle is too.)
 */
export function sameOriginReturnPath(request: Request, publicOrigin: string | undefined): string {
  const referer = request.headers.get("Referer");
  if (!referer) return "/";
  let url: URL;
  try {
    url = new URL(referer);
  } catch {
    return "/";
  }
  const trusted = new Set<string>();
  if (publicOrigin) trusted.add(publicOrigin);
  const origin = request.headers.get("Origin");
  if (origin && origin !== "null") trusted.add(origin);
  if (!trusted.has(url.origin)) return "/";
  const path = url.pathname + url.search + url.hash;
  // eslint-disable-next-line no-control-regex
  if (!path.startsWith("/") || /^\/[/\\]/.test(path) || /[\u0000-\u001f\u007f]/.test(path) || path.length > 2048) return "/";
  return path;
}
