import { type ComponentProps, useRef, useState } from "react";

import { cn } from "../../components/ui/utils.js";
import { FieldError } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { useSay } from "../../controls/toast.js";
import { errorsOf } from "../../draft/findings.js";
import { pinnedIn, pinnedText } from "../../draft/task-values.js";
import { BoxColumn } from "../../overview/column.js";
import { workspace } from "../../saved/workspace.js";
import { shortName } from "../../tasks/sets.js";
import { CallBox } from "../../workflow/nodes.js";
import { rowsFor, TextField } from "../fields/text-field.js";
import { toolList } from "../grant-tool/tools.js";
import type { TaskView } from "../view.js";

import { type Grant, grantsOf } from "./grants.js";

/** What a task may call, a box for each grant with the controls that change what it pins and that remove it. */
export function MayCallColumn({ view }: { readonly view: TaskView }) {
  const column = useRef<HTMLDivElement>(null);
  const say = useSay();
  const { session, values, linked, entries, row, faults } = view;
  const unbuilt = workspace.useSnapshot().value?.connections.unbuilt ?? [];
  const error = errorsOf(faults.found, "tools");
  const grants = grantsOf(values.tools, { linked, entries, tools: toolList.useSnapshot().value, unbuilt });
  const onRemove = ({ tool, name }: Grant) => {
    session.edit({ tools: values.tools.filter(each => each.alias !== tool.alias) });
    void session.save().then(isSaved => {
      if (isSaved) {
        say(removedText(name, shortName(row.task.name)), "draft");
      }
    });
    // The control is gone, and the focus with it.
    column.current?.focus();
  };
  return (
    <div ref={column} tabIndex={-1} className="flex min-w-0 flex-col gap-1.5 self-center">
      {grants.length === 0 ? (
        <Help>Nothing: it is granted no tools.</Help>
      ) : (
        <BoxColumn items={grants} render={grant => <GrantBox {...{ grant, view, onRemove }} />} />
      )}
      {error !== undefined && <FieldError>{error}</FieldError>}
    </div>
  );
}

const removedText = (name: string, task: string) =>
  "Removed the grant for " + name + " from " + task + " in the draft. It applies when you publish.";

interface GrantBoxProps {
  readonly grant: Grant;
  readonly view: TaskView;
  readonly onRemove: (grant: Grant) => void;
}

function GrantBox({ grant, view, onRemove }: GrantBoxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { node, line, name, tool } = grant;
  const error = errorsOf(view.faults.found, "tools", tool.alias);
  return (
    <div className="flex flex-col gap-1">
      <div className="relative [&>:first-child]:pr-[74px]">
        <CallBox node={node} line={line} />
        <BoxButton
          aria-label={"Change what is pinned for " + name}
          aria-expanded={isOpen}
          className="right-9 enabled:hover:text-draft-ink"
          onClick={() => {
            setIsOpen(!isOpen);
          }}
        >
          <Icon name="edit" />
        </BoxButton>
        <BoxButton
          aria-label={"Remove the grant for " + name}
          title="Remove grant (goes into the draft)"
          className="right-2 enabled:hover:bg-bad-fill enabled:hover:text-bad"
          onClick={({ detail }) => {
            // The second click of a double click would land on the grant that moved up into this one's place.
            if (detail < 2) {
              onRemove(grant);
            }
          }}
        >
          <Icon name="x" />
        </BoxButton>
      </div>
      {isOpen ? <PinnedField {...{ grant, view, error }} /> : error !== undefined && <FieldError>{error}</FieldError>}
    </div>
  );
}

const BoxButton = ({ className, ...props }: ComponentProps<"button">) => (
  <button
    type="button"
    className={cn(
      "absolute top-1/2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md",
      className,
    )}
    {...props}
  />
);

const sameObject = (one: string, other: string) => JSON.stringify(pinnedIn(one)) === JSON.stringify(pinnedIn(other));

/** What a grant pins, as the text of its JSON: as it was typed while it is the same object, for the caret to stay. */
function PinnedField({
  grant: { tool, name },
  view,
  error,
}: Omit<GrantBoxProps, "onRemove"> & { readonly error: string | undefined }) {
  const { session, values } = view;
  const saved = pinnedText(tool);
  const [typed, setTyped] = useState(saved);
  const text = sameObject(typed, saved) ? typed : saved;
  const problem = pinnedIn(text) ? undefined : "This is not a JSON object. Nothing is saved until it is one.";
  return (
    <>
      <TextField
        name={"with/" + tool.alias}
        label={"Pinned for " + name}
        original={saved}
        text={text}
        error={problem ?? error}
        rows={rowsFor(text)}
        onType={withText => {
          setTyped(withText);
          const change = { ...tool, withText, with: pinnedIn(withText) ?? tool.with ?? {} };
          session.edit({ tools: values.tools.map(each => (each.alias === tool.alias ? change : each)) });
        }}
      />
      {tool.expected && (
        <details className="text-[12.5px]">
          <summary>The interface it expects</summary>
          <pre className="m-0 overflow-x-auto font-mono">{JSON.stringify(tool.expected, null, 2)}</pre>
        </details>
      )}
    </>
  );
}
