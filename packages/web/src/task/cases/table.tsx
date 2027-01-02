import { type ReactNode, useSyncExternalStore } from "react";

import type { Case } from "@quasit/catalog/case";

import type { SavedCase } from "../../cases/list.js";
import { resultOf, subscribe } from "../../cases/results.js";
import { canRun, type DraftMark } from "../../cases/words.js";
import { TableHeader } from "../../components/ui/table.js";
import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../../controls/data-table.js";
import { Icon } from "../../controls/icon.js";
import { RunStatus } from "../../runs/status-mark.js";

import { caseRow } from "./row.js";

const columns = [
  ["Case", "w-[34%]"],
  ["Expects", "w-[26%]"],
  ["Last result", "w-[20%]"],
  ["", "w-[20%]"],
] as const;

/** A saved case as it was when it was opened, by its file's name in the task's `cases/`. */
export interface OpenedCase {
  readonly file: string;
  readonly saved: Case;
}

interface Props {
  readonly cases: readonly SavedCase[];
  readonly markOf: (path: string) => DraftMark;
  /** Whether no case may start now. */
  readonly off: boolean;
  readonly onRun: (saved: SavedCase) => void;
  readonly onOpen: (opened: OpenedCase) => void;
}

/**
 * A task's saved cases, one row each: its name and file, what it expects, its last result and buttons that run it and
 * open it in the test panel.
 */
export function CasesTable({ cases, markOf, ...actions }: Props) {
  return (
    <DataTable>
      <TableHeader>
        <DataRow>
          {columns.map(([title, width]) => (
            <HeadCell key={title} className={width}>
              {title}
            </HeadCell>
          ))}
        </DataRow>
      </TableHeader>
      <DataBody>
        {cases.map(saved => (
          <CaseRow key={saved.path} saved={saved} mark={markOf(saved.path)} {...actions} />
        ))}
      </DataBody>
    </DataTable>
  );
}

interface RowProps extends Pick<Props, "off" | "onRun" | "onOpen"> {
  readonly saved: SavedCase;
  readonly mark: DraftMark;
}

function CaseRow({ saved, mark, ...actions }: RowProps) {
  const result = useSyncExternalStore(subscribe, () => resultOf(saved));
  const { title, sub, expects, status, last, got } = caseRow(saved, result, mark);
  return (
    <DataRow className={cn(status === "failed" && "[&>td]:bg-row-bad")}>
      <Cell>
        {title}
        <SubLine>{sub}</SubLine>
      </Cell>
      <Cell className="font-mono text-[12.5px] [overflow-wrap:anywhere]">
        <span className="line-clamp-3" title={expects}>
          {expects}
        </span>
      </Cell>
      <Cell>
        <RunStatus status={status} text={last} />
        {got !== undefined && (
          <SubLine>
            <span className="line-clamp-3" title={got}>
              {got}
            </span>
          </SubLine>
        )}
      </Cell>
      <Cell>{rowButtons({ saved, ...actions })}</Cell>
    </DataRow>
  );
}

function rowButtons({ saved, off, onRun, onOpen }: Omit<RowProps, "mark">) {
  const { file, parsed } = saved;
  return (
    <span className="flex flex-wrap gap-1.5">
      <ConsoleButton
        small
        aria-label={"Run case " + file}
        disabled={off || !canRun(saved)}
        onClick={() => {
          onRun(saved);
        }}
      >
        <Icon name="play" />
        Run
      </ConsoleButton>
      <ConsoleButton
        small
        aria-label={"Open in test panel: case " + file}
        disabled={!canRun(saved)}
        onClick={() => {
          if ("case" in parsed) {
            onOpen({ file, saved: parsed.case });
          }
        }}
      >
        Open in test panel
      </ConsoleButton>
    </span>
  );
}

/** The small line under a cell's words. */
const SubLine = ({ children }: { readonly children: ReactNode }) => (
  <span className="block text-[12.5px] text-muted-foreground [overflow-wrap:anywhere]">{children}</span>
);
