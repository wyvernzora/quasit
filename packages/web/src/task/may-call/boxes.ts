import { counted } from "../../draft/words.js";
import { inOrder, type ToolSet } from "../grant-tool/sets.js";

import { areWritesKnown, type ToolRow } from "./rows.js";

/** A piece of the line of a box. */
interface Part {
  readonly text: string;
  readonly warns?: boolean;
}

/** One set as a box. */
export interface SetBox {
  readonly set: ToolSet;
  readonly line: readonly Part[];
  readonly isFaulty: boolean;
}

interface Connections {
  /** Those that the server could not make ready, by ID. */
  readonly unbuilt: readonly string[];
  /** Those that did not answer, whose tools may not be known. */
  readonly silent: readonly ToolSet[];
}

/** How many tasks and tools there are, and how many of the tools write once that is known of all. */
function countParts(rows: readonly ToolRow[]): Part[] {
  const tools = rows.filter(({ leadsTo }) => leadsTo.kind !== "task");
  const tasks = rows.length - tools.length;
  const reads = tools.filter(({ writes }) => writes === false).length;
  const writes = tools.filter(each => each.writes).length;
  const isKnown = areWritesKnown(rows);
  return [
    ...(tasks > 0 ? [{ text: counted(tasks, "task") }] : []),
    ...(isKnown ? [] : [{ text: counted(tools.length, "tool") }]),
    ...(isKnown && reads > 0 ? [{ text: String(reads) + " read" }] : []),
    ...(isKnown && writes > 0 ? [{ text: String(writes) + " write", warns: true }] : []),
  ];
}

function faultParts(set: ToolSet, rows: readonly ToolRow[], { unbuilt }: Connections): Part[] {
  const faults = rows.flatMap(({ fault }) => fault ?? []);
  const told = ({ length }: typeof faults, one: string, many: string) =>
    length > 0 ? [String(length) + " " + (length === 1 ? one : many)] : [];
  const gone = faults.filter(({ isGone }) => isGone);
  const texts = faults.filter(({ isText }) => isText);
  const found = faults.filter(({ isGone, isText }) => !isGone && !isText);
  const words = [
    // The name of the box says it of all that is in it.
    ...(set.kind === "gone" ? [] : told(gone, "does not exist", "do not exist")),
    ...(unbuilt.includes(set.connectionId ?? "") ? ["broken"] : []),
    ...told(texts, "pinned text is no JSON", "pinned texts are no JSON"),
    ...told(found, "needs a correction", "need a correction"),
  ];
  return words.map(text => ({ text, warns: true }));
}

function boxOf(set: ToolSet, rows: readonly ToolRow[], connections: Connections): SetBox {
  const there = set.kind === "gone" ? rows : rows.filter(({ fault }) => !fault?.isGone);
  const faults = faultParts(set, rows, connections);
  const line = [...countParts(there), ...faults];
  const silent = [{ text: "Not answering", warns: true }];
  return { set, line: line.length > 0 ? line : silent, isFaulty: faults.length > 0 || set.kind === "gone" };
}

/** A box for each set with a grant, which tells of its grants, and the `others`, which tell what they have. */
export function setBoxes(rows: readonly ToolRow[], connections: Connections) {
  const sets = inOrder([...connections.silent, ...rows.map(({ set }) => set)]);
  const members = Map.groupBy(rows, ({ set }) => set.key);
  const all = sets.map(set => {
    const own = members.get(set.key) ?? [];
    const granted = own.filter(({ tool }) => tool);
    return { isHeld: granted.length > 0, box: boxOf(set, granted.length > 0 ? granted : own, connections) };
  });
  return {
    boxes: all.filter(({ isHeld }) => isHeld).map(({ box }) => box),
    others: all.filter(({ isHeld }) => !isHeld).map(({ box }) => box),
  };
}
