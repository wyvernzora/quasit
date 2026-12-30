import { useState } from "react";

import { cn } from "../../components/ui/utils.js";
import { control, FormField, invalid } from "../../controls/form.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import { type LimitKey, type Limits, limitsOf, setLimit } from "../../manifest/limits.js";
import { shortName } from "../../tasks/sets.js";
import { type ManifestFile, refused, useEditManifest, type useManifestFile } from "../manifest/file.js";
import { leftWithWindow } from "../manifest/focus.js";

import { shownIn, type Typed, typeInto, type Write } from "./edit.js";
import { type LimitField, limitFields } from "./fields.js";

interface Props {
  /** The task's name. */
  readonly task: string;
  readonly file: ReturnType<typeof useManifestFile>;
}

/**
 * The limits in the `task.yaml` of a task, each in a field that writes every keystroke that reads into the draft;
 * disabled on a server that keeps none.
 */
export function TaskLimits({ task, file }: Props) {
  return (
    <Panel role="region" aria-labelledby="limits-title" className="gap-3 border-node px-[18px] py-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <PanelTitle id="limits-title">Limits</PanelTitle>
        <Help>Edits go into the draft and apply when you publish.</Help>
      </div>
      {"waiting" in file ? (
        file.waiting
      ) : (
        <>
          {file.failure}
          <LimitsRead task={shortName(task)} file={file} />
        </>
      )}
    </Panel>
  );
}

interface ReadProps {
  /** The task's name without its set. */
  readonly task: string;
  readonly file: ManifestFile;
}

function LimitsRead({ task, file }: ReadProps) {
  const { text } = file;
  if (text === null) {
    return refused("The draft deletes this task.yaml, so its limits cannot be changed.");
  }
  const read = limitsOf(text);
  return "refusal" in read ? refused(read.refusal) : <LimitFields {...{ task, file, text }} limits={read.limits} />;
}

interface FieldsProps extends ReadProps {
  readonly text: string;
  readonly limits: Limits;
}

/** The fields, which all stay until the focus leaves the one that has it, so that one just cleared can be typed in again. */
function LimitFields({ task, file, text, limits }: FieldsProps) {
  const [kept, setKept] = useState<readonly LimitKey[]>([]);
  const edit = useEditManifest(task, file, text);
  const write: Write = (key, amount) => {
    const edited = edit(key, source => setLimit(source, key, amount));
    return "refusal" in edited ? edited.refusal : undefined;
  };
  return (
    <div
      className="flex flex-wrap gap-[18px]"
      onFocus={() => {
        setKept(now => (now.length > 0 ? now : [...limits.keys()]));
      }}
      onBlur={event => {
        if (!leftWithWindow(event)) {
          setKept([]);
        }
      }}
    >
      {limitFields(limits, kept).map(field => (
        <LimitInput
          key={field.key}
          {...{ field, write }}
          disabled={file.draft === "off"}
          amount={limits.get(field.key)}
        />
      ))}
    </div>
  );
}

interface InputProps {
  readonly field: LimitField;
  readonly amount: number | undefined;
  readonly disabled: boolean;
  readonly write: Write;
}

function LimitInput({ field, amount, disabled, write }: InputProps) {
  const [typed, setTyped] = useState<Typed>();
  const { text, error } = shownIn(field, typed, amount);
  const name = "limit/" + field.key;
  // In a line as high as the timeout's label, so that the fields stand level.
  const label = field.isKey ? <span className="font-mono text-[12.5px]">{field.label}</span> : field.label;
  const help = field.help !== undefined && { help: <Help>{field.help}</Help> };
  return (
    <FormField name={name} label={label} error={error} {...help}>
      <input
        type="text"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        className={cn(
          control,
          "w-[140px] font-mono text-[12.5px]",
          "disabled:border-disabled-border disabled:bg-disabled disabled:text-disabled-foreground",
        )}
        {...invalid(name, error)}
        value={text}
        onChange={({ target }) => {
          setTyped(typeInto(field, target.value, amount, write));
        }}
      />
    </FormField>
  );
}
