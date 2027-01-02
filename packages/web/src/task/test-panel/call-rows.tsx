import type { ReactNode } from "react";

import { Help } from "../../controls/panel.js";
import { ReadFailure } from "../../controls/read-failure.js";
import type { Linked } from "../../tasks/saved.js";
import { readTools, toolList } from "../grant-tool/tools.js";

import { type CallPath, pathCeiling } from "./call-paths.js";
import { TestCallRow } from "./call-row.js";
import { rowIndex } from "./modes.js";
import type { Plan } from "./run.js";
import type { Panel } from "./use-plan.js";

interface Props {
  /** The paths listed, and whether the listing stopped at the ceiling. */
  readonly paths: { readonly rows: readonly CallPath[]; readonly cut: boolean };
  readonly panel: Panel;
  readonly plan: Plan;
  /** What the server had against an answer as it stands, by its target. */
  readonly faults: ReadonlyMap<string, string>;
  /** What the paths lead to. */
  readonly linked: Linked;
  /** What the panel was opened from, such as `run 7f3a9c2e`, if it was. */
  readonly from: string | undefined;
  /** The offer to pin the run's answers, over the rows. */
  readonly children: ReactNode;
}

/**
 * The test panel's "Calls this run can make": the offer to pin a run's answers, a row per path, and, when the paths stop
 * at the ceiling, what the server does with a target no row names. Which tools only read is not known while the tools
 * are not read, and then each counts as one that writes.
 */
export function TestCallRows({ paths: { rows, cut }, panel, plan, faults, linked, from, children }: Props) {
  const index = rowIndex(rows);
  const { value: tools, error } = toolList.useSnapshot();
  return (
    <div className="flex flex-col gap-0.5">
      <h3 className="text-[13px] font-bold text-ink-2">Calls this run can make</h3>
      <Help className="mb-1.5">Set before the run starts. Connection and built-in tools start refused.</Help>
      {children}
      {error !== undefined && (
        <ReadFailure what="Which tools only read" error={error} onRetry={() => void readTools()} />
      )}
      {rows.map(row => (
        <TestCallRow
          key={row.key}
          {...{ row, index, linked, tools, modes: plan.modes, setMode: panel.setMode, setMock: panel.setMock, from }}
          pins={plan.recorded}
          onPin={() => {
            panel.pin([row.id]);
          }}
          mock={panel.mocks.get(row.id) ?? "{}"}
          error={plan.mockErrors.get(row.id) ?? faults.get(row.id)}
        />
      ))}
      {cut && (
        <Help className="border-t border-hairline pt-[7px]">
          Only the first {String(pathCeiling)} paths are listed; a tool not listed is refused and a task not listed
          runs, without a model.
        </Help>
      )}
    </div>
  );
}
