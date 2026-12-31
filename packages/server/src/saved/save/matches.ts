/** For each part of the text from its start, how long an end of it is that the text also starts with. */
function repeatedStarts(text: string) {
  const lengths = new Uint32Array(text.length);
  let length = 0;
  for (let at = 1; at < text.length; at += 1) {
    length = extended(text, lengths, length, text.charCodeAt(at));
    lengths[at] = length;
  }
  return lengths;
}

/** How much of the start of `part` ends with `unit`, where `matched` of it came right before. */
function extended(part: string, starts: Uint32Array, matched: number, unit: number) {
  let length = matched;
  while (length > 0 && part.charCodeAt(length) !== unit) {
    length = starts[length - 1] ?? 0;
  }
  return part.charCodeAt(length) === unit ? length + 1 : length;
}

/**
 * Every place where `text` has `part`, also places that overlap. It looks at each character once (Knuth, Morris and
 * Pratt), since asking `indexOf` from each place takes a minute on a long text that repeats itself.
 */
export function countMatches(text: string, part: string) {
  const starts = repeatedStarts(part);
  let matched = 0;
  let count = 0;
  for (let at = 0; at < text.length; at += 1) {
    matched = extended(part, starts, matched, text.charCodeAt(at));
    if (matched === part.length) {
      count += 1;
    }
  }
  return count;
}
