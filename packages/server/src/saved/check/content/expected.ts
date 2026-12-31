import { isDeepStrictEqual } from "node:util";

import type { ToolBinding } from "@quasit/core";

import type { Target } from "../../link/target.js";

import type { BoundTask } from "./bindings.js";
import { targetKey } from "./notes.js";
import type { Registered } from "./registry.js";

type Expected = NonNullable<ToolBinding["expected"]>;

/** As core compares what a binding expects with what is there. */
const isSame = (one: Expected, other: Expected) =>
  isDeepStrictEqual(one.input, other.input) && isDeepStrictEqual(one.output, other.output);

/** Whether only the bindings say what the tool takes and gives, since its server neither lists it nor did before. */
function isUnobserved(target: Target, connections: Registered["connections"]) {
  const connection = connections.find(({ id }) => id === target.id);
  return (
    target.kind === "connection" &&
    connection !== undefined &&
    connection.basis !== "listed" &&
    !connection.tools.some(({ tool }) => tool === target.tool)
  );
}

/**
 * Tell each binding to a tool that nobody could ask for where the checked tasks do not all expect one interface of it,
 * since a run has but one. Answers those tools, by `targetKey`.
 */
export function noteDifferences(tasks: readonly BoundTask[], connections: Registered["connections"]) {
  const pinned = tasks.flatMap(({ notes, named }) =>
    named.flatMap(({ binding: { alias, expected }, target }) =>
      expected && isUnobserved(target, connections) ? [{ notes, alias, expected, key: targetKey(target) }] : [],
    ),
  );
  const first = new Map(pinned.toReversed().map(({ key, expected }) => [key, expected]));
  const differing = new Set(
    pinned.filter(({ key, expected }) => !isSame(first.get(key) ?? expected, expected)).map(({ key }) => key),
  );
  for (const { notes, alias, key } of pinned) {
    if (differing.has(key)) {
      const message = "Bindings to this tool expect different interfaces";
      notes.findings.push({ code: "incompatible", message, field: "tools", alias });
    }
  }
  return differing;
}
