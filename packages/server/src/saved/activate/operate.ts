import { UnknownCommitError } from "../../store/lock/decision.js";

import type { OperationCommand } from "./command/accept.js";
import { commitOperation } from "./commit.js";
import type { OperationOutcome } from "./outcome.js";
import { propose, type ReadyOperation } from "./propose.js";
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
 * Close what the change affects, and only then begin the transaction that makes it. Nothing that depends on it starts
 * until it is installed, or until it is known that nothing was changed. Where that is not known, it stays closed.
 */
async function activate(operating: Operating, command: OperationCommand, ready: ReadyOperation) {
  const { affected, seq, result } = ready;
  const replacement = operating.gates.close(Number(seq), affected);
  let outcome: OperationOutcome;
  try {
    outcome = await operating.decide(({ db }) => commitOperation(db, operating, command, ready));
  } catch (error) {
    if (!(error instanceof UnknownCommitError)) {
      replacement.rolledBack();
    }
    throw error;
  }
  // The same command can have been carried out by another call, whose gates are its own.
  if (outcome.state === "completed" && outcome.result.activationId === result.activationId) {
    replacement.committed();
  } else {
    replacement.rolledBack();
  }
  return outcome;
}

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
  return proposal.state === "ready" ? activate(operating, command, proposal) : proposal;
}
