import { Fragment } from "react";

import { TableHeader } from "../components/ui/table.js";
import { DraftMarkText } from "../draft/mark.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../controls/data-table.js";
import { setHash, taskHash } from "../routes/hashes.js";
import { TextLink } from "../controls/text-link.js";

import type { DraftMark } from "./saved.js";
import { setOf, shortName } from "./sets.js";
import { kindText, startedText, type TaskRow } from "./entries.js";

function taskRow(row: TaskRow, { marks, areWorkflowsRead }: Omit<Props, "rows">) {
  const set = setOf(row.task.name);
  const mark = marks?.get(row.task.name);
  return (
    <DataRow key={row.task.name}>
      <Cell>
        <TextLink href={taskHash(row.task.name)} title={row.task.name}>
          {shortName(row.task.name)}
        </TextLink>
        <span className="block break-words text-[12.5px] text-muted-foreground">{row.task.description}</span>
      </Cell>
      <Cell className="break-words">
        {set ? (
          <TextLink href={setHash(set)} className="font-mono text-[12.5px]">
            {set}
          </TextLink>
        ) : (
          "—"
        )}
      </Cell>
      <Cell>{kindText(row.task.driver)}</Cell>
      <Cell className="break-words">{areWorkflowsRead ? startedText(row) : "Not read yet"}</Cell>
      <Cell className="break-words">{callersText(row.callers)}</Cell>
      {marks && <Cell>{mark === undefined ? "—" : <DraftMarkText>{mark}</DraftMarkText>}</Cell>}
    </DataRow>
  );
}

function callersText(callers: readonly string[]) {
  return callers.length === 0
    ? "—"
    : callers.map((name, index) => (
        <Fragment key={name}>
          {index > 0 && ", "}
          <span title={name}>{shortName(name)}</span>
        </Fragment>
      ));
}

interface Props {
  readonly rows: readonly TaskRow[];
  /** What the draft makes of the tasks it changes, by name; none while it changes nothing. */
  readonly marks: ReadonlyMap<string, DraftMark> | undefined;
  /** Whether the workflows that start each were read. */
  readonly areWorkflowsRead: boolean;
}

/**
 * One row per task: its short name as a link to its page with its description beneath, its set as a link to the list
 * narrowed to it, its kind, who starts it, and the tasks that call it, each by its short name;
 * and while the draft changes anything, what it makes of the task.
 */
export function TaskTable({ rows, ...read }: Props) {
  return (
    <DataTable className="table-fixed">
      <TableHeader>
        <DataRow>
          <HeadCell className="w-[27%]">Task</HeadCell>
          <HeadCell className="w-[15%]">Set</HeadCell>
          <HeadCell className="w-[10%]">Kind</HeadCell>
          <HeadCell className="w-[19%]">Started by</HeadCell>
          <HeadCell>Called by</HeadCell>
          {read.marks && <HeadCell className="w-[13%]">Last changed</HeadCell>}
        </DataRow>
      </TableHeader>
      <DataBody>{rows.map(row => taskRow(row, read))}</DataBody>
    </DataTable>
  );
}
