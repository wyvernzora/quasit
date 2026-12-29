/** The most that a durable run's `maxBytes` may be, and the most bytes that the text of its input may have. */
export const maxRunBytes = 67_108_864;

/**
 * Room for all of a record but the values of the run, in bytes of its JSON text, escapes included. A message and what a
 * tool reported are at most 1,024 characters each, and no character takes more than 6 bytes, so two of them leave more
 * than 50,000 bytes for the path and the names: those of a target and its driver, and the revision. Core bounds none of
 * these. A name of 15,000 NUL characters takes 90,000 bytes.
 */
const besideValues = 65_536;

/**
 * The most bytes that `encodeJson` can write for a value of which core counted `maxBytes`. Core counts the text of
 * `JSON.stringify`, which has a negative zero as `0`, a byte short. Each one in a list or an object has at least another
 * byte beside it, a comma or a bracket, so at most every second byte is one.
 */
const longestText = (maxBytes: number) => Math.ceil(maxBytes * 1.5);

/**
 * The ceilings of a run's records. Values of at most `maxBytes` bytes each do not exceed them while the path and the
 * names fit in their room.
 */
export const ceilingsFor = (maxBytes: number) => ({
  frame: longestText(maxBytes) + besideValues,
  /** A task's close is named by its input and its output together. */
  subject: 2 * longestText(maxBytes) + besideValues,
});
