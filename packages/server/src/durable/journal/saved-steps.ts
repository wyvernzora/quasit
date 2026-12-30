import { isQueryTimeout, savedSteps } from "../library.js";
import { type Reading, readPatiently } from "../patient-read.js";

const waiting = { msg: "run waiting for its saved steps", code: "saved_steps_timeout" };

/**
 * The names of the steps the run has saved, by their number, however long the database takes to answer. Only the
 * library's query timeout is waited out: a lost connection is the library's to retry.
 */
export const awaitSavedSteps = (id: string, reading: Reading) =>
  readPatiently(id, { read: () => savedSteps(id), isPassing: isQueryTimeout, waiting }, reading);
