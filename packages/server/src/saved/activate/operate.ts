import { commitBehindGates } from "../install/change.js";

import type { OperationCommand } from "./command/accept.js";
import { commitOperation } from "./commit.js";
import type { OperationOutcome } from "./outcome.js";
import { propose } from "./propose.js";
import { type Operating, select } from "./selection.js";

/** The values of the secrets and the bytes that a retry is compared by, which nobody else can change meanwhile. */
const withOwnBytes = ({ receipt, secrets, ...command }: OperationCommand): OperationCommand => ({
  ...command,
  secrets: new Map(secrets),
  receipt: {
    ...receipt,
    preconditions: Uint8Array.from(receipt.preconditions),
    intent: Uint8Array.from(receipt.intent),
  },
});

/**
 * Change the settings that are live, once, however often the command is sent. All that is changed becomes live in one
 * activation, or nothing does.
 *
 * An `UnknownCommitError` comes out as it is, and the lock is lost with it: whether the change was made can then only be
 * told by whoever holds the lock next, who gives this function the same command. Whenever it rejects otherwise, this
 * call has changed nothing, but another call with the same command may have: only sending the command again tells.
 */
export async function operate(operating: Operating, accepted: OperationCommand): Promise<OperationOutcome> {
  const command = withOwnBytes(accepted);
  const selection = await operating.decide(({ db }) => select(db, operating, command));
  if ("state" in selection) {
    return selection;
  }
  const proposal = await propose(operating, command, selection);
  if (proposal.state !== "ready") {
    return proposal;
  }
  const { seq, affected, result } = proposal;
  return commitBehindGates(operating.gates, { seq, affected, activationId: result.activationId }, () =>
    operating.decide(({ db }) => commitOperation(db, operating, command, proposal)),
  );
}
