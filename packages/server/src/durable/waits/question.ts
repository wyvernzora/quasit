import { createHash } from "node:crypto";

import type { RunWait } from "../../store/waits/store.js";

import type { WaitingCall } from "./answer.js";

/**
 * The ID of the wait of a call, the same whenever it is made. The name of the saved `open` covers the whole input of the
 * call, and nobody can make one without the run's key, so an answer that is given under the ID counts for no other
 * question. Waits are stored under it: a change of this loses them.
 */
export const waitIdOf = ({ runId, operation }: WaitingCall) =>
  createHash("sha256")
    .update(JSON.stringify(["quasit wait", 1, runId, operation.position, operation.name]))
    .digest("base64url");

/**
 * Whether the row is that of this call, whose step the caller has read and opened itself. To be asked before a row is
 * shown, decided or gone by. Somebody who can write to the database but has no key could otherwise show one question
 * and have the answer count for another, and a row may be left from a question whose steps were taken away.
 *
 * It tells nothing more, and the other columns can be changed as well. That the call is a wait, and of which kind, shows
 * in the opened step alone. That a person approved shows in the sealed answer alone.
 */
export const isWaitOf = ({ id, runId, path, position }: RunWait, call: WaitingCall) =>
  id === waitIdOf(call) && runId === call.runId && path === call.path && position === call.operation.position;
