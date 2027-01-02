import { useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { chosenName } from "../../tasks/set-choice.js";
import { setText } from "../../tasks/sets.js";
import { Question } from "../../workflows/change/question.js";
import { SaveTold } from "../../workflows/change/save-told.js";
import {
  doesText,
  type EditedWorkflow,
  type LiveTasks,
  type LiveWorkflow,
  producerWords,
  taskName,
} from "../../workflows/live/entries.js";
import { wordsText } from "../../workflows/words.js";

import { DeleteConfirm } from "./delete.js";
import { type FormFields, type WorkflowForm, workflowOf } from "./form.js";
import { formErrors } from "./save.js";
import type { FormSave } from "./use-save.js";

interface Props {
  /** The workflow as it is live, or nothing for a new one, which has no Delete. */
  readonly stored: LiveWorkflow | undefined;
  readonly form: WorkflowForm;
  readonly fields: FormFields;
  readonly tasks: LiveTasks;
  readonly saving: FormSave;
  /** Drop what is typed for what the server has. */
  readonly onLoad: () => void;
}

/**
 * The form's buttons: save, which asks first where the workflow is live after it, and Delete, which asks as well; and
 * under them what came of the last save.
 */
export function ConfigFooter({ stored, form, fields, tasks, saving, onLoad }: Props) {
  const [asked, setAsked] = useState<"save" | "delete">();
  const { end, save, busy, action } = saving;
  const label = stored ? "Save" : "Create workflow";
  const { workflow } = workflowOf(form, fields);
  const done = () => {
    setAsked(undefined);
  };
  const start = () => {
    if (Object.keys(formErrors(form, fields)).length > 0 || stored?.enabled === false) {
      void save();
    } else {
      setAsked("save");
    }
  };
  return (
    <>
      {footerButtons({ label, line: end.line, busy, isSaved: stored !== undefined, onSave: start, onAsk: setAsked })}
      {asked === "save" && (
        <Question
          title={(stored ? "Save " : "Create ") + form.name + "?"}
          text={"It goes live at once: it " + doesText(workflow, tasks) + "."}
          no="Not now"
          what={form.name + " was saved"}
          onYes={() => void save().then(done)}
          onNo={done}
          {...{ yes: label, action }}
        />
      )}
      {stored && asked === "delete" && <DeleteConfirm workflow={stored} onKeep={done} onDeleted={onLoad} />}
      <SaveTold
        {...{ end, onLoad, name: form.name, typed: wordsOf({ ...workflow, set: chosenName(form.set) }, tasks) }}
        action={asked === "save" ? undefined : action}
        wordsOf={there => wordsOf(there, tasks)}
      />
    </>
  );
}

interface Buttons {
  readonly label: string;
  readonly line: string | undefined;
  readonly busy: boolean;
  /** Whether it is of a workflow that is there, which can be deleted. */
  readonly isSaved: boolean;
  readonly onSave: () => void;
  readonly onAsk: (asked: "delete") => void;
}

const footerButtons = ({ label, line, busy, isSaved, onSave, onAsk }: Buttons) => (
  <div className="flex flex-wrap items-center gap-3">
    <ConsoleButton look="now" disabled={busy} onClick={onSave}>
      <Icon name="now" />
      {label}, applies now
    </ConsoleButton>
    {line !== undefined && savedLine(line)}
    <span className="flex-1" />
    {isSaved && (
      <ConsoleButton
        look="danger"
        disabled={busy}
        onClick={() => {
          onAsk("delete");
        }}
      >
        Delete
      </ConsoleButton>
    )}
  </div>
);

const savedLine = (saved: string) => (
  <span className="flex items-center gap-1.5 font-semibold text-ok">
    <Icon name="ok" />
    {saved}
  </span>
);

/** What of a workflow its form edits, in words. */
export const wordsOf = (
  { name, set, taskId, producer, input }: EditedWorkflow & Pick<LiveWorkflow, "set">,
  tasks: LiveTasks,
) =>
  [
    ["Name", name],
    ["Set", setText(set ?? "")],
    ["Task it starts", taskName(taskId, tasks)],
    ["Trigger", wordsText(producerWords(producer, tasks))],
    ["Poll settings", producer.kind === "poll" ? JSON.stringify(producer.settings ?? {}) : ""],
    ["Fixed input", JSON.stringify(input)],
  ] as const;
