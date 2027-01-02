/** Settle each text a write carried that the page has not typed over since. */
export function settleCarried(
  carried: ReadonlyMap<string, string | undefined>,
  touched: Map<string, string | undefined>,
) {
  for (const [path, text] of carried) {
    if (touched.get(path) === text) {
      touched.delete(path);
    }
  }
}
