/** How the header counts the server's problems: "1 problem", "2 problems", and nothing at all when there are none. */
export function problemsLabel(count: number) {
  if (count === 0) {
    return undefined;
  }
  return String(count) + (count === 1 ? " problem" : " problems");
}
