import type { Deployed } from "../connections/problems.js";
import type { WorkflowGate } from "../workflows/gate.js";

import type { SettingsParts } from "./parts.js";

/**
 * What runs on the stored settings again, in the queue of settings writes and pulls, so it is ordered with them:
 * `reread` over the tasks `deployed` reads anew after a save, and `reconnect` over the tasks the server runs now after a
 * secret changed, which a secret has nothing to do with, so it reads no file.
 */
export function settingsAgain(
  workflows: Pick<WorkflowGate, "queue" | "apply">,
  parts: Pick<SettingsParts, "reconnect">,
  deployed: () => Promise<Deployed>,
  closing: () => boolean,
) {
  return {
    /** Changes nothing when the read fails or shutdown has begun. Never rejects. */
    reread: () =>
      workflows.queue
        .run(async () => {
          const found = await deployed();
          if (!closing()) {
            workflows.apply(found);
          }
        })
        .catch(() => undefined),
    /** As a settings write does, shutdown or not, since shutdown waits for every write before the connections close. */
    reconnect: () =>
      workflows.queue.run(() => {
        parts.reconnect();
        return Promise.resolve();
      }),
  };
}
