import { type ComponentProps, useRef } from "react";

import { cn } from "../../components/ui/utils.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { ReadFailure } from "../../controls/read-failure.js";
import { useSay } from "../../controls/toast.js";
import { draftState, typed } from "../../draft/store.js";
import { BoxColumn } from "../../overview/column.js";
import { isUnloaded, type TaskEntry } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";
import { CallBox } from "../../workflow/nodes.js";
import type { ManifestFile } from "../manifest/file.js";
import type { TaskReads } from "../reads.js";

import type { Calls } from "./calls.js";
import { removeControl, removedText } from "./control.js";
import type { GrantEdits } from "./edits.js";
import { type Grant, neverCalledText } from "./grants.js";
import { grantsToast } from "./toast.js";

/** The column's heading, with how many of the grants are never called when any is. */
export function MayCallHeading({ grants }: { readonly grants: readonly Grant[] }) {
  const never = neverCalledText(grants);
  return (
    <h3 className="text-[13px] font-bold text-ink-2">
      May call
      {never && (
        <span className="ml-2 inline-flex items-center gap-1 text-[12px] font-semibold text-warn">
          <Icon name="broken" />
          {never}
        </span>
      )}
    </h3>
  );
}

interface Props extends Pick<GrantBoxProps, "calls" | "edits"> {
  readonly task: TaskEntry;
  readonly grants: readonly Grant[];
  readonly contracts: TaskReads["contracts"];
}

/** What a task may call, a box per grant with the control that removes it, and why its tools could not be read. */
export function MayCallColumn({ task, grants, contracts: { error, reload }, calls, edits }: Props) {
  const column = useRef<HTMLDivElement>(null);
  const remove = useRemove(shortName(task.name));
  const onRemove: Remove = (...removed) => {
    remove(...removed);
    // The control is gone or disabled, and the focus with it.
    column.current?.focus();
  };
  return (
    <div ref={column} tabIndex={-1} className="flex min-w-0 flex-col gap-1.5 self-center">
      {grants.length === 0 ? (
        <Help>{isUnloaded(task) ? "Not known while the task does not load." : "Nothing: it is granted no tools."}</Help>
      ) : (
        <BoxColumn items={grants} render={grant => <GrantBox {...{ grant, calls, edits, onRemove }} />} />
      )}
      {error !== undefined && <ReadFailure what="The tools it may call" error={error} onRetry={reload} />}
    </div>
  );
}

/** Takes a grant out of a file, whose text without it is `text`. */
type Remove = (file: ManifestFile, grant: Grant, text: string) => void;

/** Writes the file without a grant into the draft as text typed into it is, and says so. */
function useRemove(task: string): Remove {
  const say = useSay();
  return ({ path, published }, { node }, text) => {
    const starts = draftState().files.size === 0;
    typed(path, text, published);
    say(grantsToast([{ text, published }], task, removedText(node.title, task, starts)), "draft");
  };
}

interface GrantBoxProps {
  readonly grant: Grant;
  readonly calls: Calls;
  /** None where the grants cannot be removed, whose boxes then have no control. */
  readonly edits: GrantEdits | undefined;
  readonly onRemove: Remove;
}

function GrantBox({ grant, calls, edits, onRemove }: GrantBoxProps) {
  const { alias, node, line, uncalled } = grant;
  const box = <CallBox {...{ node, line, uncalled }} />;
  const removal = edits?.removals.get(alias);
  if (edits === undefined || removal === undefined) {
    return box;
  }
  const { text, ...words } = removeControl(grant, calls, removal);
  return (
    <div className="relative [&>:first-child]:pr-[42px]">
      {box}
      <RemoveButton
        {...words}
        disabled={text === undefined}
        onClick={({ detail }) => {
          // The second click of a double click would land on the grant that moved up into this one's place.
          if (text !== undefined && detail < 2) {
            onRemove(edits.file, grant, text);
          }
        }}
      />
    </div>
  );
}

const RemoveButton = ({ label, ...props }: { readonly label: string } & ComponentProps<"button">) => (
  <button
    type="button"
    aria-label={label}
    className={cn(
      "absolute top-1/2 right-2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md",
      "enabled:hover:bg-bad-fill enabled:hover:text-bad disabled:cursor-not-allowed disabled:text-muted-foreground/50",
    )}
    {...props}
  >
    <Icon name="x" />
  </button>
);
