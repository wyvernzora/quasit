import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { ReadFailure } from "../../controls/read-failure.js";
import { BoxColumn } from "../../overview/column.js";
import { isUnloaded, type TaskEntry } from "../../tasks/entries.js";
import { CallBox } from "../../workflow/nodes.js";
import type { TaskReads } from "../reads.js";

import { type Grant, neverCalledText } from "./grants.js";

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

interface Props {
  readonly task: TaskEntry;
  readonly grants: readonly Grant[];
  readonly contracts: TaskReads["contracts"];
}

/** What a task may call, a box per grant, and why its tools could not be read. */
export function MayCallColumn({ task, grants, contracts: { error, reload } }: Props) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 self-center">
      {grants.length === 0 ? (
        <Help>{isUnloaded(task) ? "Not known while the task does not load." : "Nothing: it is granted no tools."}</Help>
      ) : (
        <BoxColumn items={grants} render={grantBox} />
      )}
      {error !== undefined && <ReadFailure what="The tools it may call" error={error} onRetry={reload} />}
    </div>
  );
}

const grantBox = ({ node, line, uncalled }: Grant) => <CallBox {...{ node, line, uncalled }} />;
