import { decodeTask, taskDigest } from "../save/authored.js";

import type { SubjectTask } from "./subject.js";

/** The version, or nothing for bytes that are not the ones that the snapshot selects. */
export function storedTask(
  authored: Uint8Array,
  { name, driver, digest }: Pick<SubjectTask, "name" | "driver" | "digest">,
) {
  try {
    const task = decodeTask(authored);
    return task.name === name && task.driver === driver && taskDigest(task) === digest ? task : undefined;
  } catch {
    return undefined;
  }
}
