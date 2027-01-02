import type { CheckFinding } from "@quasit/api/internal";

import { findingsOf, findingsText, type Found } from "../../draft/findings.js";
import { type EditedTool, pinnedIn, pinnedText, targetKey } from "../../draft/task-values.js";
import { targetName } from "../../tasks/saved.js";
import { byName, shortName } from "../../tasks/sets.js";
import type { Offered } from "../grant-tool/offered.js";
import { setOfTarget } from "../grant-tool/sets.js";

import type { Known } from "./grants.js";

/** What is wrong with a grant, each told beside what it is about. */
export interface Fault {
  /** Whether nothing is there that it leads to. */
  readonly isGone: boolean;
  /** Whether what it pins is no JSON object. */
  readonly isText: boolean;
  readonly target?: string | undefined;
  readonly pinned?: string | undefined;
  readonly expected?: string | undefined;
}

/** One row of the drawer: something granted, as often as it is, or that can be granted. */
export interface ToolRow extends Omit<Offered, "id" | "writes"> {
  /** Stays when what it leads to is granted, and when it is not any more. */
  readonly key: string;
  /** Its name, with the one in the code where another grant leads there too. */
  readonly label: string;
  /** Nothing while that is not known. */
  readonly writes: boolean | undefined;
  /** The grant, or none yet. */
  readonly tool?: EditedTool;
  readonly fault?: Fault | undefined;
}

interface About {
  readonly known: Known;
  readonly found: Found;
}

const goneCodes = ["broken_link", "missing_tool"];

/** Whether nothing is there that a grant leads to, by what was read or else by the check. */
function isGone({ target }: EditedTool, { linked, tools }: Known, findings: readonly CheckFinding[]) {
  const { kind, id } = target;
  // While the connections are not read, nothing of a list has a name to be offered by.
  const isListed =
    linked.connections !== undefined &&
    tools?.connections.find(({ connectionId }) => connectionId === id)?.state === "listed";
  return (
    setOfTarget(target, linked).kind === "gone" ||
    (kind === "builtin" && linked.builtins?.some(each => each.id === id) === false) ||
    isListed ||
    findings.some(({ code }) => goneCodes.includes(code))
  );
}

const fieldOf = ({ code }: CheckFinding, tool: EditedTool) =>
  code === "invalid_pins" ? "pinned" : code === "incompatible" && tool.expected ? "expected" : "target";

function faultOf(tool: EditedTool, isOffered: boolean, { known, found }: About): Fault | undefined {
  const findings = findingsOf(found, "tools", tool.alias);
  const told = Object.groupBy(findings, finding => fieldOf(finding, tool));
  const { target = [], pinned = [], expected = [] } = told;
  const isText = pinnedIn(pinnedText(tool)) === undefined;
  const isMissing = !isOffered && isGone(tool, known, findings);
  if (findings.length === 0 && !isText && !isMissing) {
    return undefined;
  }
  return {
    ...{ isGone: isMissing, isText, target: findingsText(target), expected: findingsText(expected) },
    pinned: isText ? "This is not a JSON object. Nothing is saved until it is one." : findingsText(pinned),
  };
}

/** What a grant is, then its name in the code where that is not the last segment, and the properties that it pins. */
function lineOf({ alias, with: pinned = {} }: EditedTool, name: string, what: string) {
  const names = Object.keys(pinned);
  const parts = [what, alias !== shortName(name) && "as " + alias, names.length > 0 && "Pinned: " + names.join(", ")];
  return parts.filter(Boolean).join(", ");
}

interface Granted {
  readonly key: string;
  readonly tool: EditedTool;
  /** What can be granted that it leads to, if that is known. */
  readonly item: Offered | undefined;
  readonly isTwin: boolean;
}

/** A tool under its connection, or a whole name where nothing tells more. */
const ownTitle = (target: string, leadsTo: EditedTool["target"], { kind }: ToolRow["set"]) =>
  leadsTo.kind === "connection" && kind === "connection" ? leadsTo.tool : target;

function grantRow({ key, tool, item, isTwin }: Granted, about: About): ToolRow {
  const { target: leadsTo } = tool;
  const { linked } = about.known;
  const target = targetName(leadsTo, linked);
  const set = setOfTarget(leadsTo, linked);
  const fault = faultOf(tool, item !== undefined, about);
  return {
    ...{
      key,
      tool,
      leadsTo,
      target,
      set,
      fault,
      writes: item?.writes,
      title: item?.title ?? ownTitle(target, leadsTo, set),
    },
    label: isTwin ? target + " as " + tool.alias : target,
    line: lineOf(tool, target, fault?.isGone ? "Does not exist" : (item?.line ?? "")),
  };
}

/** What a task is granted and what else it can be, by name, each grant a row of its own. */
export function toolRows(tools: readonly EditedTool[], offered: readonly Offered[], about: About): ToolRow[] {
  const held = Map.groupBy(tools, ({ target }) => targetKey(target));
  const items = new Map(offered.map(item => [item.id, item]));
  const granted = [...held].flatMap(([id, twins]) =>
    twins.map((tool, nth) =>
      grantRow({ key: id + String(nth), tool, item: items.get(id), isTwin: twins.length > 1 }, about),
    ),
  );
  const others = offered
    .filter(({ id }) => !held.has(id))
    .map(({ id, ...item }): ToolRow => ({ ...item, key: id + "0", label: item.target }));
  return [...granted, ...others].sort((one, other) => byName(one.title, other.title));
}

/** Whether it is known of each tool in the rows if it writes. A task is no tool. */
export const areWritesKnown = (rows: readonly ToolRow[]) =>
  rows.every(({ leadsTo, writes }) => leadsTo.kind === "task" || writes !== undefined);

/** What tells the rows with a fault, also once they have none. */
export const faultMarks = (rows: readonly ToolRow[]) =>
  rows.flatMap(({ key, tool, fault }) => (tool && fault ? [key, tool.alias] : []));

/** The heads of the groups in their order. Of "Tools" it is not known whether they write. */
const titles = ["To correct", "Reads", "Writes", "Tools", "Tasks"] as const;

function titleOf({ key, tool, leadsTo, writes }: ToolRow, first: readonly string[]): (typeof titles)[number] {
  if (first.includes(key) || first.includes(tool?.alias ?? key)) {
    return "To correct";
  }
  if (leadsTo.kind === "task") {
    return "Tasks";
  }
  return writes === undefined ? "Tools" : writes ? "Writes" : "Reads";
}

/** The rows whose name the filter is part of, in their groups, those of the marks in `first` before all others. */
export function rowGroups(rows: readonly ToolRow[], first: readonly string[], query: string) {
  const sought = query.trim().toLowerCase();
  const left = rows.filter(({ title }) => title.toLowerCase().includes(sought));
  const groups = Object.groupBy(left, row => titleOf(row, first));
  return titles.flatMap(title => (groups[title] ? [{ title, rows: groups[title] }] : []));
}

/** Of a group, what its own tick changes, and whether all of it is granted, or some. */
export function groupTick(rows: readonly ToolRow[]) {
  const free = rows.filter(({ tool, off }) => !tool && !off);
  const granted = rows.filter(({ tool }) => tool);
  return { free, granted, isAll: granted.length > 0 && free.length === 0, isSome: granted.length > 0 };
}
