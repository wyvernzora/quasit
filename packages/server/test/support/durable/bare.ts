import { limitsFor } from "@quasit/core";

/** What the envelope of a run that binds nothing holds beside its task and its input. */
export const bare = {
  limits: limitsFor(),
  snapshot: { tasks: [] },
  terms: { hosts: [], grants: [], sources: [] },
};
