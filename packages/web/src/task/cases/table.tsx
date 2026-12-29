import { type ReactNode, useSyncExternalStore } from "react";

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

interface Props {
  readonly cases: readonly SavedCase[];
  readonly markOf: (path: string) => DraftMark;
  /** Whether no case may start now. */
  readonly off: boolean;
  readonly onRun: (saved: SavedCase) => void;
}

/** A task's saved cases, one row each: its name and file, what it expects, its last result and a button that runs it. */
export function CasesTable({ cases, markOf, off, onRun }: Props) {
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
          <CaseRow key={saved.path} saved={saved} mark={markOf(saved.path)} off={off} onRun={onRun} />
        ))}
      </DataBody>
    </DataTable>
  );
}

interface RowProps extends Pick<Props, "off" | "onRun"> {
  readonly saved: SavedCase;
  readonly mark: DraftMark;
}

function CaseRow({ saved, mark, off, onRun }: RowProps) {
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
      <Cell>
        <ConsoleButton
          small
          aria-label={"Run case " + saved.file}
          disabled={off || !canRun(saved)}
          onClick={() => {
            onRun(saved);
          }}
        >
          <Icon name="play" />
          Run
        </ConsoleButton>
      </Cell>
    </DataRow>
  );
}

/** The small line under a cell's words. */
const SubLine = ({ children }: { readonly children: ReactNode }) => (
  <span className="block text-[12.5px] text-muted-foreground [overflow-wrap:anywhere]">{children}</span>
);
