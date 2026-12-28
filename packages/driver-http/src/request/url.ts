function rejectPath(): never {
  throw new Error("Request path must stay under the base URL");
}

/** Resolve a request under the base URL's origin and path. Query parameters come only from `query`. */
export function requestUrl(base: URL, path: string, query: Readonly<Record<string, string>> = {}) {
  checkPath(path);
  const url = resolvedUnder(base, path);
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.append(key, value);
  }
  return url;
}

function checkPath(path: string) {
  // The URL parser drops tabs and newlines, so reject controls and spaces before it sees the path.
  if (!path.startsWith("/") || path.startsWith("//") || /[\\?#\s\p{Cc}]/u.test(path)) {
    rejectPath();
  }
  path.split("/").forEach(checkSegment);
}

/** A dot, slash, backslash or percent sign left after one decoding could resolve outside the base path. */
function checkSegment(segment: string) {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    rejectPath();
  }
  if (decoded === "." || decoded === ".." || /[/\\%]/.test(decoded)) {
    rejectPath();
  }
}

function resolvedUnder(base: URL, path: string) {
  const prefix = base.pathname.replace(/\/$/, "");
  const url = new URL(base.origin + prefix + path);
  const inside = url.pathname === prefix || url.pathname.startsWith(prefix + "/");
  if (url.origin !== base.origin || !inside || url.search || url.hash) {
    rejectPath();
  }
  return url;
}
