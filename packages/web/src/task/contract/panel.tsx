import { Chip } from "../../controls/chip.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import { errorsOf } from "../../draft/findings.js";
import { fieldLabels, type TextKey } from "../../draft/task-values.js";
import { TextField } from "../fields/text-field.js";
import { editedText, type TaskView } from "../view.js";

import { schemaOf } from "./schemas.js";
import { inputNote, outputNote } from "./words.js";

/** What the task takes and returns, each as the text of its schema, with who passes the one and reads the other. */
export function TaskContract({ view }: { readonly view: TaskView }) {
  const callers = view.row.callers.map(({ name }) => name);
  return (
    <Panel role="region" aria-labelledby="contract-title" className="gap-3.5 border-node px-[18px] py-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <PanelTitle id="contract-title">Contract</PanelTitle>
        <Help>What it takes and returns, as JSON Schemas. Edits go into the draft and apply when you publish.</Help>
        <span className="flex-1" />
        <Chip tone={view.mark ? "draft" : "mute"} icon="draft" className="shrink whitespace-normal">
          {editedText(view)}
        </Chip>
      </div>
      <div className="flex flex-col gap-1" title={callers.join(", ") || undefined}>
        <Help>
          <strong>Input:</strong> {inputNote(callers)}
        </Help>
        <Help>
          <strong>Output:</strong> {outputNote(callers)}
        </Help>
      </div>
      <TextBoxes view={view} keys={["inputSchemaText", "outputSchemaText"]} />
    </Panel>
  );
}

/** The options of the task's driver and the limits that it sets itself, each as the text of its JSON. */
export const TaskLimits = ({ view }: { readonly view: TaskView }) => (
  <Panel role="region" aria-labelledby="limits-title" className="gap-3 border-node px-[18px] py-4">
    <div className="flex flex-wrap items-center gap-2.5">
      <PanelTitle id="limits-title">Options and limits</PanelTitle>
      <Help>Edits go into the draft and apply when you publish.</Help>
    </div>
    <TextBoxes view={view} keys={["options", "limitsText"]} />
  </Panel>
);

interface BoxesProps {
  readonly view: TaskView;
  readonly keys: readonly TextKey[];
}

/** Texts side by side, each in a box that keeps whatever is typed, with what the check found of it. */
function TextBoxes({ view: { session, values, original, faults }, keys }: BoxesProps) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(320px,100%),1fr))] gap-3.5">
      {keys.map(key => (
        <TextField
          key={key}
          name={key}
          label={fieldLabels[key]}
          original={original[key]}
          text={values[key]}
          error={errorsOf(faults.found, key)}
          schema={schemaOf(key, session.task.driver)}
          onType={text => {
            session.edit({ [key]: text });
          }}
        />
      ))}
    </div>
  );
}
