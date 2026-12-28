import { ApiError, describe, unanswered } from "../../api/client.js";
import { ConsoleButton } from "../../controls/button.js";
import { folderHash } from "../../routes/hashes.js";
import type { Workflow } from "../../settings/document.js";
import { useSay } from "../../controls/toast.js";
import type { SettingsStore } from "../../settings/use-document.js";
import { changedText, refusedText, unansweredText } from "../../workflows/actions.js";

import { deleteBody } from "./form.js";
import { goFrom } from "./save.js";

interface Props {
  readonly workflow: Workflow;
  readonly settings: SettingsStore;
  /** Say why the delete did not happen. */
  readonly onFailed: (text: string) => void;
  readonly onKeep: () => void;
}

const refusal = (error: unknown) =>
  error instanceof ApiError && error.status === 409
    ? changedText
    : error instanceof ApiError && error.code === "invalid"
      ? refusedText(error.message)
      : describe(error);

/**
 * The question before a workflow is deleted, in red; deleting it opens its folder and says so. It cannot be confirmed
 * while another read or write of the settings is in flight.
 */
export function DeleteConfirm({ workflow, settings, onFailed, onKeep }: Props) {
  const say = useSay();
  const remove = () => {
    const { answer } = settings.state;
    if (answer === undefined || settings.state.busy !== undefined) {
      return;
    }
    const sent = location.hash;
    void settings.write(deleteBody(answer, workflow.id)).then(outcome => {
      if ("error" in outcome && unanswered(outcome.error)) {
        say(unansweredText(outcome.reread), "info");
      } else if ("error" in outcome) {
        onFailed(refusal(outcome.error));
      } else {
        goFrom(sent, folderHash(workflow.folder ?? ""));
        say("Deleted workflow " + workflow.name + ". Its runs stay in Runs. Its task is unchanged.");
      }
    });
  };
  return (
    <div
      role="alertdialog"
      aria-labelledby="delete-title"
      className="flex flex-col gap-2 rounded-md border-[1.5px] border-bad p-2.5"
    >
      <strong id="delete-title">Delete {workflow.name}?</strong>
      <span>It stops at once. Its runs stay in Runs, and its task is not changed.</span>
      <div className="flex gap-2">
        <ConsoleButton look="risk" autoFocus disabled={settings.state.busy !== undefined} onClick={remove}>
          Delete workflow
        </ConsoleButton>
        <ConsoleButton onClick={onKeep}>Keep it</ConsoleButton>
      </div>
    </div>
  );
}
