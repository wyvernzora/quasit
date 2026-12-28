/** A hash's path segments, each unescaped on its own, and its query; none when a segment is not a valid escape. */
export function parsedHash(hash: string) {
  const [path = "", query] = hash.replace(/^#/, "").split("?", 2);
  try {
    return { segments: path.split("/").map(decodeURIComponent), query };
  } catch {
    return undefined;
  }
}
