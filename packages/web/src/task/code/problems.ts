const counted = (count: number, noun: string) => String(count) + " " + noun + (count === 1 ? "" : "s");

/** The heading of the Problems strip, in the design's words: the errors that keep the tests from running, then notes. */
export function problemsHeading(errors: number, notes: number) {
  const also = notes ? ", " + counted(notes, "note") : "";
  if (errors === 0) {
    return "No errors" + also + ".";
  }
  return counted(errors, "error") + also + ". Tests can’t run until they are fixed.";
}

/** The strip's last row: the errors elsewhere in the workspace, which may refuse a test that meets one. */
export const elsewhereText = (count: number) =>
  count === 1
    ? "1 error lies elsewhere in the workspace; a test that meets it may be refused."
    : String(count) + " errors lie elsewhere in the workspace; a test that meets one may be refused.";
