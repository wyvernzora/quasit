import { type ReactNode, useRef, useState } from "react";

import { cn } from "../../components/ui/utils.js";
import { control, FormField, invalid } from "../../controls/form.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";
import { useSay } from "../../controls/toast.js";
import { draftState, loadDraft, typed as typeIntoDraft, useDraftState } from "../../draft/store.js";
import { type LimitKey, type Limits, limitsOf, setLimit } from "../../manifest/limits.js";
import { useRead } from "../../reads/use-read.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";
import { publishedFiles } from "../history/commit-files.js";

import { type Change, shownIn, textBefore, type Typed, typeInto, type Write } from "./edit.js";
import { type LimitField, limitFields } from "./fields.js";

interface Props {
  readonly task: TaskEntry;
  readonly commit: string | undefined;
}

/**
 * The limits in the `task.yaml` of a task, as the draft has the file or else as Published has it, each in a field that
 * writes every keystroke that reads into the draft; disabled on a server that keeps none. A task whose files the server
 * does not list has no such panel.
 */
export function TaskLimits({ task, commit }: Props) {
  if (task.path === undefined) {
    return null;
  }
  return (
    <Panel role="region" aria-labelledby="limits-title" className="gap-3 border-node px-[18px] py-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <PanelTitle id="limits-title">Limits</PanelTitle>
        <Help>Edits go into the draft and apply when you publish.</Help>
      </div>
      <LimitsRead task={shortName(task.name)} file={task.path + "/task.yaml"} commit={commit} />
    </Panel>
  );
}

interface ReadProps {
  /** The task's name without its set. */
  readonly task: string;
  readonly file: string;
  readonly commit: string | undefined;
}

function LimitsRead({ task, file, commit }: ReadProps) {
  const { data, error, reload } = useRead(() => publishedFiles(commit), commit ?? "");
  const draft = useDraftState();
  if (draft.status === "unread") {
    return <Reading what="The draft" error={draft.error} onRetry={() => void loadDraft()} />;
  }
  if (data === undefined) {
    return <Reading what="The files" error={error} onRetry={reload} />;
  }
  const published = data[file];
  const text = draft.files.has(file) ? draft.files.get(file) : (published ?? "");
  if (typeof text !== "string") {
    return refused("The draft deletes this task.yaml, so its limits cannot be changed.");
  }
  const read = limitsOf(text);
  if ("refusal" in read) {
    return refused(read.refusal);
  }
  return <LimitFields {...{ task, file, published, text }} limits={read.limits} disabled={draft.status === "off"} />;
}

const refused = (why: string): ReactNode => <p className="text-ink-2">{why}</p>;

interface TextProps extends Omit<ReadProps, "commit"> {
  readonly published: string | undefined;
  /** The file's text in the working state. */
  readonly text: string;
}

interface FieldsProps extends TextProps {
  readonly limits: Limits;
  readonly disabled: boolean;
}

/** The fields, which all stay while one has the focus, so that one just cleared can be typed in again. */
function LimitFields({ limits, disabled, ...file }: FieldsProps) {
  const [kept, setKept] = useState<readonly LimitKey[]>([]);
  const write = useWrite(file);
  return (
    <div
      className="flex flex-wrap gap-[18px]"
      onFocus={() => {
        setKept([...limits.keys()]);
      }}
      onBlur={() => {
        setKept([]);
      }}
    >
      {limitFields(limits, kept).map(field => (
        <LimitInput key={field.key} {...{ field, disabled, write }} amount={limits.get(field.key)} />
      ))}
    </div>
  );
}

/** Writes a limit into the draft as text typed into the file is, and says so when that starts a draft. */
function useWrite({ task, file, published, text }: TextProps): Write {
  const say = useSay();
  const last = useRef<Change>(undefined);
  return (key, amount) => {
    const before = textBefore(last.current, key, text);
    const edited = setLimit(before, key, amount);
    if ("refusal" in edited) {
      return edited.refusal;
    }
    const starts = draftState().files.size === 0;
    last.current = { key, before, after: edited.text };
    typeIntoDraft(file, edited.text, published);
    if (starts) {
      say("Started a draft. Your change to " + task + " is in it; Published is unchanged.", "draft");
    }
    return undefined;
  };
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
