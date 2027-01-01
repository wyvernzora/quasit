import { UnknownCommitError } from "../../store/lock/decision.js";

import type { GateCloser, Target } from "./gates.js";

/** An activation that is still to be made, under the number and the ID that it is to have. */
export interface IntendedActivation {
  readonly seq: bigint;
  readonly activationId: string;
  /** What is closed until the activation is installed. */
  readonly affected: ReadonlyMap<string, Target>;
}

/** What a command that makes an activation comes to. Only one that was carried out has a result. */
interface CommandOutcome {
  readonly state: string;
  readonly result?: { readonly activationId: string };
}

/**
 * Close what the activation affects, and only then `commit` it, which begins the transaction. Nothing that depends on
 * it starts until it is installed, or until it is known that nothing was changed. Where that is not known, it stays
 * closed, and an `UnknownCommitError` comes out as it is.
 */
export async function commitBehindGates<Outcome extends CommandOutcome>(
  gates: GateCloser,
  { seq, activationId, affected }: IntendedActivation,
  commit: () => Promise<Outcome>,
): Promise<Outcome> {
  const replacement = gates.close(Number(seq), affected);
  let outcome: Outcome;
  try {
    outcome = await commit();
  } catch (error) {
    if (!(error instanceof UnknownCommitError)) {
      replacement.rolledBack();
    }
    throw error;
  }
  // The same command can have been carried out by another call, whose gates are its own.
  if (outcome.result?.activationId === activationId) {
    replacement.committed();
  } else {
    replacement.rolledBack();
  }
  return outcome;
}
