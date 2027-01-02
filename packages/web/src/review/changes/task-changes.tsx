import type { SavedTarget, SavedTask } from "@quasit/api/internal";

import { CodeBlock, Part } from "../../code/blocks.js";
import { Help } from "../../controls/panel.js";
import { fieldLabels, toolJson } from "../../draft/task-values.js";
import { fieldWord } from "../field-words.js";

import { ShownComparison } from "./shown-comparison.js";

type Field = keyof typeof fieldLabels;

interface Props {
  /** Null for a task that is new. */
  readonly before: SavedTask | null;
  /** Null for a task that is removed. */
  readonly after: SavedTask | null;
  /** The fields that differ, as the server names them. */
  readonly fields: readonly string[];
  /** What a tool calls, by its name of now. */
  readonly nameOf: (target: SavedTarget) => string;
}

const isShown = (field: string): field is Field => Object.hasOwn(fieldLabels, field);
const shownFields = Object.keys(fieldLabels).filter(isShown);

const titleOf = (field: string) => fieldWord(field).replace(/^./, first => first.toUpperCase());

function pathOf(field: Field, { driver }: SavedTask) {
  if (field === "source") {
    return driver === "typescript" ? "task.ts" : "task.md";
  }
  return field + (field === "description" ? ".txt" : ".json");
}

/** Two versions of a task, field by field, or the one that there is whole. */
export function TaskChanges({ before, after, fields, nameOf }: Props) {
  const textOf = (task: SavedTask, field: Field) =>
    field === "tools" ? task.tools.map(tool => toolJson(tool, nameOf(tool.target))).join("\n") : task[field];
  if (!before || !after) {
    const only = before ?? after;
    return only && shownFields.map(field => wholeField(field, textOf(only, field), pathOf(field, only)));
  }
  const others = fields.filter(field => !isShown(field));
  return (
    <>
      {fields.filter(isShown).map(field => (
        <Part key={field} title={titleOf(field)}>
          <ShownComparison
            before={textOf(before, field)}
            after={textOf(after, field)}
            path={pathOf(field, after)}
            label={titleOf(field)}
          />
        </Part>
      ))}
      {others.length > 0 && <Help>Changed too: {others.map(fieldWord).join(", ")}</Help>}
    </>
  );
}

const wholeField = (field: Field, text: string, path: string) =>
  text !== "" && (
    <Part key={field} title={titleOf(field)}>
      <CodeBlock lines={text.split(/\r\n?|\n/)} path={path} />
    </Part>
  );
