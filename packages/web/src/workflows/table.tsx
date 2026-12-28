import type { RunSummary } from "../api/client.js";
import { TableHeader } from "../components/ui/table.js";
import { DataBody, DataRow, DataTable, HeadCell } from "../controls/data-table.js";
import type { Problem, Workflow } from "../settings/document.js";

import { workflowRow } from "./workflow-row.js";

/** A row of the table: a workflow of the document, at its index there, with the server's problem with it. */
export interface WorkflowRow {
  readonly workflow: Workflow;
  readonly problem: Problem | undefined;
}

export interface TableProps {
  readonly rows: readonly WorkflowRow[];
  readonly last: (id: string) => RunSummary | null | undefined;
  readonly nextAt: (id: string) => number | undefined;
  /** A write is in flight, so no switch takes another. */
  readonly busy: boolean;
  readonly onSwitch: (workflow: Workflow) => void;
  readonly onRunOnce: (workflow: Workflow) => void;
}

const columns = [
  ["On", "w-[9%]"],
  ["Workflow", "w-[22%]"],
  ["Task", "w-[15%]"],
  ["Trigger", "w-[21%]"],
  ["Last run", "w-[13%]"],
  ["Next run", "w-[11%]"],
  ["", "w-[9%]"],
] as const;

/**
 * One row per workflow, as the design's list tables them: its switch, its name with what the server cannot run of it,
 * its task, its trigger in words, its newest run, when it next runs, and a button that runs it once now, which a
 * broken workflow cannot.
 */
export function WorkflowsTable({ rows, ...cells }: TableProps) {
  const now = Date.now();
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
      <DataBody>{rows.map(row => workflowRow(row, { ...cells, now }))}</DataBody>
    </DataTable>
  );
}
