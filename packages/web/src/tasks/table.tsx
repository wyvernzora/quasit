import { TableHeader } from "../components/ui/table.js";
import { DraftMarkText } from "../draft/mark.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../controls/data-table.js";
import { setHash, taskHash } from "../routes/hashes.js";
import { TextLink } from "../controls/text-link.js";

import type { DraftMark } from "./saved.js";
import { setOf, setText, shortName } from "./sets.js";
import { kindText, startedText, type TaskRow } from "./entries.js";

function taskRow(row: TaskRow, { marks, areAutomationsRead }: Omit<Props, "rows">) {
  const set = setOf(row.task.name);
  const mark = marks?.get(row.task.taskId);
  return (
    <DataRow key={row.task.taskId}>
      <Cell>
        <TextLink href={taskHash(row.task.taskId)} title={row.task.name}>
          {shortName(row.task.name)}
        </TextLink>
        <span className="block break-words text-[12.5px] text-muted-foreground">{row.task.description}</span>
      </Cell>
      <Cell className="break-words">
        <TextLink href={setHash("tasks", row.task.setId)} className="font-mono text-[12.5px]">
          {setText(set)}
        </TextLink>
      </Cell>
      <Cell>{kindText(row.task.driver)}</Cell>
      <Cell label="Started by" className="break-words">
        {areAutomationsRead ? startedText(row) : "Not read yet"}
      </Cell>
      <Cell label="Called by" className="break-words">
        {row.callers.map(({ name }) => name).join(", ") || "—"}
      </Cell>
      {marks && <Cell label="Last changed">{mark === undefined ? "—" : <DraftMarkText>{mark}</DraftMarkText>}</Cell>}
    </DataRow>
  );
}

interface Props {
  readonly rows: readonly TaskRow[];
  /** What the draft makes of the tasks it changes, by ID; none while it changes nothing. */
  readonly marks: ReadonlyMap<string, DraftMark> | undefined;
  /** Whether the automations that start each were read. */
  readonly areAutomationsRead: boolean;
}

/**
 * One row per task: its short name as a link to its page with its description beneath, its set as a link to the list
 * narrowed to it, its kind, who starts it, and the tasks that call it;
 * and while the draft changes anything, what it makes of the task.
 */
export function TaskTable({ rows, ...read }: Props) {
  return (
    <DataTable className="min-w-[35rem] table-fixed">
      <TableHeader>
        <DataRow>
          <HeadCell className="w-[24%]">Task</HeadCell>
          <HeadCell className="w-[16%]">Set</HeadCell>
          <HeadCell className="w-[15%]">Kind</HeadCell>
          <HeadCell className="w-[16%]">Started by</HeadCell>
          <HeadCell>Called by</HeadCell>
          {read.marks && <HeadCell className="w-[15%]">Last changed</HeadCell>}
        </DataRow>
      </TableHeader>
      <DataBody>{rows.map(row => taskRow(row, read))}</DataBody>
    </DataTable>
  );
}
