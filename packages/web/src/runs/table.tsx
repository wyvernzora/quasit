import type { SavedRun } from "@quasit/api/internal";

import { TableHeader } from "../components/ui/table.js";
import { cn } from "../components/ui/utils.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../controls/data-table.js";
import { runHash, taskHash } from "../routes/hashes.js";
import { shortName } from "../tasks/sets.js";
import { TextLink } from "../controls/text-link.js";

import { notKnown, shortRun, startedBy, startText, tookText, type Words } from "./words.js";
import { RunStatus } from "./status-mark.js";

const columns = [
  ["Status", "w-[13%]"],
  ["Run", "w-[9%]"],
  ["Task", "w-[21%]"],
  ["Started by", "w-[26%]"],
  ["Started", "w-[19%]"],
  ["Took", "w-[12%]"],
] as const;

/** Words that lead somewhere as a link, or as plain text. */
const wordsText = ({ text, href }: Words) => (href === undefined ? text : <TextLink href={href}>{text}</TextLink>);

/** By the ID of the task, which it keeps when it is renamed. */
const taskLink = (task: string, taskId = task) => (
  <TextLink href={taskHash(taskId)} title={task}>
    {shortName(task)}
  </TextLink>
);

function runRow(run: SavedRun, now: number) {
  return (
    <DataRow key={run.runId} className={cn(run.status === "failed" && "[&>td]:bg-row-bad")}>
      <Cell>
        <RunStatus status={run.status} />
      </Cell>
      <Cell>
        <TextLink href={runHash(run.runId)} title={run.runId}>
          {shortRun(run.runId)}
        </TextLink>
      </Cell>
      <Cell>{run.task === undefined ? notKnown : taskLink(run.task, run.taskId)}</Cell>
      <Cell>{wordsText(startedBy(run))}</Cell>
      <Cell>{startText(run, now)}</Cell>
      <Cell>{tookText(run, now)}</Cell>
    </DataRow>
  );
}

/**
 * Runs as the console's design tables them, one row each: the status, the run and its task as links, who started it,
 * when, and how long it took. A failed run's row is tinted.
 */
export function RunTable({ runs }: { readonly runs: readonly SavedRun[] }) {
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
      <DataBody>{runs.map(run => runRow(run, now))}</DataBody>
    </DataTable>
  );
}
