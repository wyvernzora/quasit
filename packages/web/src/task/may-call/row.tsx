import { useState } from "react";

import { cn } from "../../components/ui/utils.js";
import { FieldError } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { TextLink } from "../../controls/text-link.js";
import { type EditedTool, pinnedIn, pinnedText } from "../../draft/task-values.js";
import { taskHash } from "../../routes/hashes.js";
import { TextField } from "../fields/text-field.js";
import { toolList } from "../grant-tool/tools.js";
import type { TaskView } from "../view.js";

import { interfaceOf } from "./grants.js";
import type { ToolRow } from "./rows.js";
import { Tick } from "./tick.js";

interface Props {
  readonly row: ToolRow;
  readonly view: TaskView;
  readonly onTick: () => void;
}

/** Whether a row is unfolded: from its first fault on, until somebody folds it. */
function useUnfolded(isFaulty: boolean) {
  const [isOpen, setIsOpen] = useState<boolean>();
  if (isFaulty && isOpen === undefined) {
    setIsOpen(true);
  }
  return [isOpen ?? false, setIsOpen] as const;
}

/** What is granted or can be: its tick, its name and what it is, and for a grant all of it once it is unfolded. */
export function ToolRowItem({ row, view, onTick }: Props) {
  const { tool, label, fault } = row;
  const [isOpen, setIsOpen] = useUnfolded(fault !== undefined);
  return (
    <li className={cn("flex flex-col border-b border-hairline", fault && "-mx-2 bg-warn-fill px-2")}>
      <div className="flex items-center gap-1">
        <RowTick {...{ row, onTick }} />
        {tool && (
          <button
            type="button"
            aria-label={"Details of " + label}
            aria-expanded={isOpen}
            className="inline-flex size-9 flex-none items-center justify-center rounded-md hover:bg-accent"
            onClick={() => {
              setIsOpen(!isOpen);
            }}
          >
            <Icon name="chev" className={isOpen ? "rotate-180" : ""} />
          </button>
        )}
      </div>
      {tool && isOpen && <GrantDetails key={tool.alias} {...{ row, tool, view }} />}
    </li>
  );
}

function RowTick({ row: { tool, title, line, off, writes }, onTick }: Omit<Props, "view">) {
  const obstacle = tool ? undefined : off;
  return (
    <label className="flex min-h-[46px] min-w-0 flex-1 items-center gap-2.5 py-1.5">
      <Tick isOn={tool !== undefined} disabled={obstacle !== undefined} onTick={onTick} />
      <span className={cn("min-w-0 flex-1 [overflow-wrap:anywhere]", obstacle && "text-muted-foreground")}>
        <strong className="block">{title}</strong>
        <span className={cn("block text-[12.5px] text-muted-foreground", writes && "font-semibold text-warn")}>
          {obstacle ?? line}
        </span>
      </span>
    </label>
  );
}

const told = (text: string | undefined) =>
  text !== undefined && (
    <div className="whitespace-pre-wrap">
      <FieldError>{text}</FieldError>
    </div>
  );

interface DetailsProps extends Omit<Props, "onTick"> {
  readonly tool: EditedTool;
}

/** What the code calls a grant by, what it pins and the interface that it expects, each with what is wrong with it. */
function GrantDetails({ row, tool, view }: DetailsProps) {
  const { leadsTo, label, fault } = row;
  return (
    <div className="flex flex-col gap-2.5 pb-3 pl-7">
      {told(fault?.target)}
      <p>
        In the code: <code className="font-mono text-[12.5px] font-semibold">{tool.alias}</code>
      </p>
      <PinnedField {...{ tool, label, view, error: fault?.pinned }} />
      {told(fault?.expected)}
      {tool.expected && (
        <details className="text-[12.5px]">
          <summary>The interface it expects</summary>
          <pre className="m-0 overflow-x-auto font-mono">{JSON.stringify(tool.expected, null, 2)}</pre>
        </details>
      )}
      {leadsTo.kind === "task" && view.linked.tasks.has(leadsTo.id) && (
        <TextLink href={taskHash(leadsTo.id)} className="self-start">
          Open the task
        </TextLink>
      )}
    </div>
  );
}

const sameObject = (one: string, other: string) => JSON.stringify(pinnedIn(one)) === JSON.stringify(pinnedIn(other));

interface PinnedProps {
  readonly tool: EditedTool;
  readonly label: string;
  readonly view: TaskView;
  readonly error: string | undefined;
}

/** What a grant pins, as the text of its JSON: as it was typed while it is the same object, for the caret to stay. */
function PinnedField({ tool, label, view: { session, values, linked }, error }: PinnedProps) {
  const saved = pinnedText(tool);
  const [typed, setTyped] = useState(saved);
  const text = sameObject(typed, saved) ? typed : saved;
  const tools = toolList.useSnapshot().value;
  return (
    <TextField
      name={"with/" + tool.alias}
      label={"Pinned for " + label}
      original={saved}
      text={text}
      error={error}
      schema={interfaceOf(tool, linked, tools)?.input}
      isPartial
      onType={withText => {
        setTyped(withText);
        const change = { ...tool, withText, with: pinnedIn(withText) ?? tool.with ?? {} };
        session.edit({ tools: values.tools.map(each => (each.alias === tool.alias ? change : each)) });
      }}
    />
  );
}
