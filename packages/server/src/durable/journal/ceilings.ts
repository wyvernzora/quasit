/** The most that a durable run's `maxBytes` may be, and the most bytes that the text of its input may have. */
export const maxRunBytes = 67_108_864;

/**
 * Room in a record for a call's path and names: those of its target and its driver, and the revision. Core bounds none
 * of these. In bytes of the JSON text, escapes included, so a name of 15,000 NUL characters takes 90,000.
 */
export const maxNameBytes = 50_000;

/**
 * Room for all of a record but the values of the run. A message and what a tool reported are at most 1,024 characters
 * each, and no character takes more than 6 bytes, so two of them leave over 3,000 bytes for the record's own members.
 * The binding that a call used, which is in a subject alone, is at most 64 characters of one byte, and is among those.
 */
const besideValues = maxNameBytes + 15_536;

/**
 * Room that the record of a call's result has beside its ceiling, for what the call did to the private state of its
 * run. The most is the wins of a claim of 1,000 entries, each with an ID, an expiry, a position and the names of these
 * in under 100 bytes. The keys themselves need none: they are in the call's input, which core charged to the same limit
 * as the output beside them.
 */
export const receiptRoom = 131_072;

/**
 * The most bytes that `encodeJson` can write for a value of which core counted `maxBytes`. Core counts the text of
 * `JSON.stringify`, which has a negative zero as `0`, a byte short. Each one in a list or an object has at least another
 * byte beside it, a comma or a bracket, so at most every second byte is one.
 */
const longestText = (maxBytes: number) => Math.ceil(maxBytes * 1.5);

/**
 * The most bytes that the JSON text of a request to a model or of the response to it may have. A conversation is not
 * charged to a run's `maxBytes`. To copy, hash and seal more would hold up the whole process for too long.
 */
export const maxModelBytes = 16_777_216;

/** The ceiling of the records of a request to a model and of its subject. */
export const modelStepBytes = longestText(maxModelBytes) + besideValues;

/**
 * The ceilings of a run's records. Values of at most `maxBytes` bytes each do not exceed them while the path and the
 * names fit in their room.
 */
export const ceilingsFor = (maxBytes: number) => ({
  frame: longestText(maxBytes) + besideValues,
  /** A task's close is named by its input and its output together. */
  subject: 2 * longestText(maxBytes) + besideValues,
});
