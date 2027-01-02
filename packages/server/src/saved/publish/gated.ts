import { randomUUID } from "node:crypto";

import { reserveActivation } from "../../store/saved/operations/write.js";
import { automationGates } from "../activate/decide/gates.js";
import { commitBehindGates } from "../install/change.js";
import type { GateCloser } from "../install/gates.js";
import type { Reviewing } from "../review/reviewing.js";
import { judgeAutomations } from "../review/automations.js";

import type { PublicationCommand } from "./command.js";
import { commitReviewed } from "./commit.js";
import { type PublicationOutcome, type Publishing, readBasis, selectReviewed } from "./select.js";

/** What reviewed code is made live with, over the gates of what may start. */
export interface GatedPublishing extends Publishing, Pick<Reviewing, "decide"> {
  readonly gates: GateCloser;
}

/** The bytes that a retry is compared by, which nobody else can change while they are waited with. */
const withOwnBytes = ({ receipt, ...command }: PublicationCommand): PublicationCommand => ({
  ...command,
  receipt: {
    ...receipt,
    preconditions: Uint8Array.from(receipt.preconditions),
    intent: Uint8Array.from(receipt.intent),
  },
});

/**
 * Make live what was reviewed, a draft or what was live before, once, however often the command is sent. What is not
 * code stays as it is: the draft, the settings, the secrets and the work that has started. The answer does not wait for
 * the installation that opens the gates again.
 */
export async function publish(publishing: GatedPublishing, accepted: PublicationCommand): Promise<PublicationOutcome> {
  const command = withOwnBytes(accepted);
  const { reads, decide, gates } = publishing;
  const read = await readBasis(publishing, command);
  // So that no gate closes for a command that is settled or refused.
  const selection = await decide(({ db }) => selectReviewed(db, publishing, command, read));
  if (selection.state !== "ready") {
    return selection;
  }
  const judged = await judgeAutomations(publishing, selection.review);
  // Finished means that nothing was newly broken, and the context says whether that is still so.
  if (!judged || judged.automations.broken.length > 0) {
    // Another copy of the command can have been carried out meanwhile, which its receipt tells.
    const present = await decide(({ db }) => selectReviewed(db, publishing, command, read));
    return present.state === "ready"
      ? { state: "conflict", requestId: command.request.requestId, reason: "context", heads: present.heads }
      : present;
  }
  const { held, automations } = judged;
  const { moves } = automations;
  const intended = { seq: await reserveActivation(reads), activationId: randomUUID() };
  return commitBehindGates(gates, { ...intended, affected: new Map(automationGates(moves)) }, () =>
    decide(({ db }) => commitReviewed(db, publishing, command, { ...intended, read: selection.read, moves, held })),
  );
}
