import { TableHeader } from "./components/ui/table.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "./data-table.js";
import { taskHash } from "./route.js";
import { WorkflowState } from "./status-mark.js";
import { shortName } from "./task-sets.js";
import { kindText, type TaskRow } from "./tasks.js";
import { TextLink } from "./text-link.js";

/** The workflows that start a task, each a link to the workflows with its state in words when it starts nothing. */
function Starters({ row }: { readonly row: TaskRow }) {
  if (row.starters.length === 0) return "—";
  return (
    <ul className="flex flex-col gap-0.5">
      {row.starters.map(({ workflow, status }) => (
        <li key={workflow.id} className="flex flex-wrap items-center gap-x-2">
          <TextLink href="#workflows">{workflow.name}</TextLink>
          <WorkflowState status={status} />
        </li>
      ))}
    </ul>
  );
}

/**
 * One row per task: its name as a link to its page with its description beneath, its kind, the workflows that start
 * it, the tasks that call it, and how many tools it binds.
 */
export function TaskTable({ rows }: { readonly rows: readonly TaskRow[] }) {
  return (
    <DataTable className="table-fixed">
      <TableHeader>
        <DataRow>
          <HeadCell className="w-[34%]">Task</HeadCell>
          <HeadCell className="w-[12%]">Kind</HeadCell>
          <HeadCell>Started by</HeadCell>
          <HeadCell className="w-[20%]">Called by</HeadCell>
          <HeadCell className="w-20 text-right">Calls</HeadCell>
        </DataRow>
      </TableHeader>
      <DataBody>
        {rows.map(row => (
          <DataRow key={row.task.name}>
            <Cell>
              <TextLink href={taskHash(row.task.name)} title={row.task.name}>
                {shortName(row.task.name)}
              </TextLink>
              <span className="block text-[12.5px] text-muted-foreground">{row.task.description}</span>
            </Cell>
            <Cell>{kindText(row.task.driver)}</Cell>
            <Cell>
              <Starters row={row} />
            </Cell>
            <Cell className="break-words">{row.callers.join(", ") || "—"}</Cell>
            <Cell className="text-right">{row.task.tools.length}</Cell>
          </DataRow>
        ))}
      </DataBody>
    </DataTable>
  );
}
