import { MissingRecords } from "../../store/saved/draft/contents.js";
import type { SaveCommand } from "../commands/accept.js";

import { commitSave } from "./commit.js";
import type { SaveOutcome } from "./outcome.js";
import { propose } from "./proposal.js";
import { type Saving, select, type Selection } from "./selection.js";

/** How often a command is prepared before its sender is told that other saves keep coming between. */
const maxPreparations = 5;

/** The bytes that a retry is compared by, which nobody else can change while they are waited with. */
const withOwnBytes = ({ receipt, ...command }: SaveCommand): SaveCommand => ({
  ...command,
  receipt: {
    ...receipt,
    preconditions: Uint8Array.from(receipt.preconditions),
    intent: Uint8Array.from(receipt.intent),
  },
});

/** Prepare the command on what is selected, and decide. Answers what is selected instead if that has changed. */
async function attempt(saving: Saving, command: SaveCommand, selected: Selection) {
  try {
    const proposal = await propose(saving.reads, command, selected);
    return await saving.decide(({ db }) => commitSave(db, saving, command, { selected, proposal }));
  } catch (error) {
    if (!(error instanceof MissingRecords)) {
      throw error;
    }
    const present = await saving.decide(({ db }) => select(db, saving, command));
    const { draftId, liveId } = selected.heads;
    if ("state" in present || present.heads.draftId !== draftId || present.heads.liveId !== liveId) {
      return present;
    }
    throw error;
  }
}

/**
 * Carry out a command once, however often it is sent. Each preparation is held to what the author saw the first time.
 *
 * An `UnknownCommitError` comes out as it is, and the lock is lost with it: whether the draft was saved can then only
 * be told by whoever holds the lock next, who gives this function the same command. Rejects with a `SaveRefusal` for
 * edits that do not make a whole draft of the present one. That can also be because others changed it since, as when a
 * case is put back under a task that is gone by now. Whenever it rejects otherwise, this call has stored nothing, but
 * another call with the same command may have: only sending the command again tells.
 */
export async function saveDraft(saving: Saving, accepted: SaveCommand): Promise<SaveOutcome> {
  const command = withOwnBytes(accepted);
  let selected = await saving.decide(({ db }) => select(db, saving, command));
  for (let tried = 0; tried < maxPreparations && !("state" in selected); tried += 1) {
    selected = await attempt(saving, command, selected);
  }
  if (!("state" in selected)) {
    return { state: "busy", requestId: command.receipt.requestId };
  }
  if (selected.state === "completed") {
    saving.onSaved();
  }
  return selected;
}
