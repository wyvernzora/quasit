import type { ReactNode } from "react";

import type { ReadState } from "../code/view.js";
import { changesManifest } from "../../draft/overlay.js";
import { useDraftState } from "../../draft/store.js";
import type { ContractsAnswer } from "../../tasks/may-call.js";
import { Help } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";

import { type CallPath, pathCeiling } from "./call-paths.js";
import type { RecordedAnswers } from "./recorded.js";
import { TestCallRow } from "./call-row.js";
import { type Modes, rowIndex, type TestMode } from "./modes.js";

interface Props {
  /** The paths listed, none until the contracts are read, and whether the listing stopped at the ceiling. */
  readonly paths: { readonly rows: readonly CallPath[]; readonly cut: boolean } | undefined;
  readonly contracts: ReadState<ContractsAnswer>;
  readonly modes: Modes;
  readonly mocks: ReadonlyMap<string, string>;
  readonly mockErrors: ReadonlyMap<string, string>;
  readonly setMode: (target: string, mode: TestMode) => void;
  readonly setMock: (target: string, text: string) => void;
  /** The entries a pin sends of the run the panel was opened from, by target, and its ID. */
  readonly recorded: RecordedAnswers;
  readonly runId: string | undefined;
  readonly pin: (targets: readonly string[]) => void;
  /** The offer to pin the run's answers, over the rows. */
  readonly children: ReactNode;
}

/**
 * The test panel's "Calls this run can make": the offer to pin a run's answers, a row per path, or that the contracts
 * are being read or why they could not be; and, when the paths stop at the ceiling, what the server does with a
 * target no row names. The rows are Published's manifests', so a draft that changes one says so under them.
 */
export function TestCallRows({ paths, contracts, modes, mocks, mockErrors, setMode, setMock, ...run }: Props) {
  const index = rowIndex(paths?.rows ?? []);
  const manifests = changesManifest([...useDraftState().files.keys()]);
  return (
    <div className="flex flex-col gap-0.5">
      <h3 className="text-[13px] font-bold text-ink-2">Calls this run can make</h3>
      <Help className="mb-1.5">Set before the run starts. Connection and built-in tools start refused.</Help>
      {run.children}
      {paths === undefined ? (
        <Reading what="The tools it may call" error={contracts.error} onRetry={contracts.reload} />
      ) : (
        paths.rows.map(row => (
          <TestCallRow
            key={row.key}
            {...{ row, index, modes, setMode, setMock }}
            pins={run.recorded}
            runId={run.runId ?? ""}
            onPin={() => {
              run.pin([row.node.target]);
            }}
            mock={mocks.get(row.node.target) ?? "{}"}
            error={mockErrors.get(row.node.target)}
          />
        ))
      )}
      {manifests && <Help className="pt-[7px]">The draft changes a task.yaml. The calls listed are Published’s.</Help>}
      {paths?.cut && (
        <Help className="border-t border-hairline pt-[7px]">
          Only the first {String(pathCeiling)} paths are listed; a tool not listed is refused and a task not listed
          runs.
        </Help>
      )}
    </div>
  );
}
