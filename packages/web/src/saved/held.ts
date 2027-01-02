import type { SavedWorkspace } from "@quasit/api/internal";

import { workspace } from "./workspace.js";

/** Whether the server carries out runs. */
export type RunsState = SavedWorkspace["runs"];

/** Why the server carries out no run, and the way out. */
const reasons: Readonly<Record<Extract<RunsState, { state: "held" }>["reason"], string>> = {
  requested: "The server was started with --hold. Start it without.",
  other_key:
    "What was stored cannot be opened. The encryption key is probably not the one it was stored with. Start the " +
    "server with the right key: nothing is lost. If a secret was set since, start with the right key and --hold " +
    "first, set that secret again, and then restart without --hold. If the key is gone for good, cancel the waiting " +
    "runs, set the secrets again and restart.",
  failed_launches:
    "The server ended twice shortly after its start. A run may be why. Cancel the run that you suspect and restart. " +
    "If none is to blame, start once with --hold and then without.",
  no_headroom: "A run was taken up 100 times without coming to its end. Cancel it and restart.",
};

/** That no run is carried out, and why, while the server holds them. */
export const heldText = (runs: RunsState | undefined) =>
  runs?.state === "held" ? "No run is carried out. " + reasons[runs.reason] : undefined;

/** The same as the server told last. */
export const useHeldText = () => heldText(workspace.useSnapshot().value?.runs);
