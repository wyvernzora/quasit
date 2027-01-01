import { listActivations } from "@quasit/api/internal";

import { via } from "../api/client.js";
import { followed } from "../saved/followed.js";

export interface LiveVersion {
  /** Its number among all that was published and rolled back, "0" before the first. */
  readonly version: string;
  /** When it became live, in epoch milliseconds, unless only changes of the settings are told of. */
  readonly since?: number;
}

/** The version that is live. A change of the settings makes another activation live, of the same version. */
export const liveVersion = followed<LiveVersion>({
  keyOf: ({ heads }) => heads.codeSeq,
  read: async ({ heads }) => {
    const { activations } = await listActivations({}, { via });
    const made = activations.find(({ operation }) => operation !== "operation");
    return { heads, key: heads.codeSeq, value: { version: heads.codeSeq, ...(made && { since: made.activatedAt }) } };
  },
});
