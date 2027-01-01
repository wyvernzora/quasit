import type { ReviewView } from "@quasit/api/internal";

import { Panel, PanelTitle } from "../controls/panel.js";
import { TextLink } from "../controls/text-link.js";
import { counted } from "../draft/words.js";
import { taskHash } from "../routes/hashes.js";

import { fieldWord } from "./field-words.js";
import type { Names } from "./names.js";

type Changes = ReviewView["changes"];

export interface ChangedRow {
  readonly taskId: string;
  readonly name: string;
  /** What changes of it, by the fields that the server names. */
  readonly line: string;
}

type Changed = Changes["tasks"][number];

function partsOf({ before, after, fields }: Changed) {
  const whole = before ? (after ? [] : ["removed"]) : ["new"];
  const renamed = before && after && before.name !== after.name ? ["renamed from " + before.name] : [];
  return [...whole, ...renamed, ...fields.filter(field => field !== "name").map(fieldWord)];
}

/** A row for each task that changes, or of which a case does, by name. */
export function changedRows({ tasks, cases }: Pick<Changes, "tasks" | "cases">, names: Names): ChangedRow[] {
  const owners = cases.flatMap(({ before, after }) => [
    ...new Set([before, after].flatMap(side => (side ? [side.taskId] : []))),
  ]);
  const parts = new Map(tasks.map(task => [task.taskId, partsOf(task)]));
  const rows = [...new Set([...parts.keys(), ...owners])].map(taskId => {
    const ownCases = owners.filter(owner => owner === taskId).length;
    const all = [...(parts.get(taskId) ?? []), ...(ownCases > 0 ? [counted(ownCases, "case")] : [])].join(", ");
    return { taskId, name: names.task(taskId), line: all.charAt(0).toUpperCase() + all.slice(1) };
  });
  return rows.sort((one, other) => one.name.localeCompare(other.name, "en"));
}

/** The tasks that change, one row each with what changes of it. */
export function ChangedTasks({ rows }: { readonly rows: readonly ChangedRow[] }) {
  return (
    <Panel role="region" aria-label="Changed tasks">
      <PanelTitle>Changed tasks</PanelTitle>
      {rows.map(({ taskId, name, line }) => (
        <span key={taskId} className="min-w-0">
          <TextLink href={taskHash(taskId)} className="font-mono text-[12px] font-semibold [overflow-wrap:anywhere]">
            {name}
          </TextLink>
          <span className="block text-[12.5px] text-muted-foreground">{line}</span>
        </span>
      ))}
    </Panel>
  );
}
