import { limitsFor } from "@quasit/core";

/** What the envelope of a run that binds nothing holds beside its task and its input. */
export const bare = {
  limits: limitsFor(),
  snapshot: { tasks: [] },
  terms: { state: "server", hosts: [], grants: [], sources: [] },
} as const;
