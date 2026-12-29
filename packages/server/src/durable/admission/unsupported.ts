import { codes, QuasitError, type TaskRevision, type TaskSnapshot } from "@quasit/core";

import { writingTools } from "../../engine/tools/writers.js";

/** Refuse a run that can reach what the host of durable runs does not have, whatever its test plan would answer. */
export function refuseUnsupported(reached: readonly TaskRevision[], tasks: TaskSnapshot["tasks"]) {
  for (const { manifest } of reached) {
    const writer = manifest.tools?.find(({ target }) => writingTools.has(target) && !tasks.has(target));
    if (writer) {
      throw new QuasitError(
        codes.invalid,
        `Task ${manifest.name} uses ${writer.target}. A durable run cannot use a tool that writes`,
      );
    }
  }
}
