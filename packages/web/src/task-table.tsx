import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table.js";
import { taskHash } from "./route.js";
import { WorkflowState } from "./status-mark.js";
import { kindText, type TaskRow } from "./tasks.js";
import { TextLink } from "./text-link.js";

/** The workflows that start a task, each a link to the workflows with its state in words when it starts nothing. */
function Starters({ row }: { readonly row: TaskRow }) {
  if (row.starters.length === 0) return <span className="text-muted-foreground">None</span>;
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
 * it, how many tasks call it, named beneath, and how many tools it binds.
 */
export function TaskTable({ rows }: { readonly rows: readonly TaskRow[] }) {
  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="w-[38%]">Name</TableHead>
          <TableHead className="w-28">Kind</TableHead>
          <TableHead>Started by</TableHead>
          <TableHead className="w-[18%]">Called by</TableHead>
          <TableHead className="w-16 text-right">Calls</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(row => (
          <TableRow key={row.task.name} className="align-top">
            <TableCell>
              <TextLink href={taskHash(row.task.name)} className="font-mono font-medium">
                {row.task.name}
              </TextLink>
              <p className="truncate text-muted-foreground" title={row.task.description}>
                {row.task.description}
              </p>
            </TableCell>
            <TableCell>{kindText(row.task.driver)}</TableCell>
            <TableCell className="whitespace-normal">
              <Starters row={row} />
            </TableCell>
            <TableCell>
              {row.callers.length}
              <p className="truncate font-mono text-xs text-muted-foreground" title={row.callers.join(", ")}>
                {row.callers.join(", ")}
              </p>
            </TableCell>
            <TableCell className="text-right">{row.task.tools.length}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
