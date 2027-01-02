import {
  type BindingCheck,
  checkBindings,
  compileContract,
  type Contract,
  type HostTool,
  QuasitError,
  type SchemaTier,
  type TaskRevision,
} from "@quasit/core";
import type { ToolTypes } from "@quasit/driver-typescript";

import { toolTypes } from "../../../check/tool-types.js";
import type { ProjectedBinding } from "../../link/project.js";
import { interfaceDigest } from "../interface.js";

import { assumption, checkAssumed } from "./assumed.js";
import { noteDifferences } from "./expected.js";
import { type TaskNotes, targetKey } from "./notes.js";
import { type Registered, registryOf } from "./registry.js";

/** A task whose bindings are to be checked. */
export interface BoundTask {
  readonly notes: TaskNotes;
  /** Those of its bindings that lead somewhere. */
  readonly named: readonly ProjectedBinding[];
  readonly isWhole: boolean;
  /** Absent for a task that was not prepared, which nothing can be bound to. */
  readonly revision: TaskRevision | undefined;
}

/** The whole of what a target takes and gives, as an answer in its place is held to it. */
export interface TargetInterface extends Pick<Contract, "input" | "output"> {
  readonly schemaTier: SchemaTier | undefined;
}

export interface CheckedBindings {
  /** What the caller sees of its tools, for each task of which every binding holds. */
  readonly types: Map<TaskNotes, readonly ToolTypes[]>;
  /** By `targetKey`, the one interface that the bindings which hold were checked against. */
  readonly interfaces: Map<string, TargetInterface>;
}

const unsupported = ["unsupported_interface", "The schemas of this tool cannot be used"] as const;

const schemaRefusal = "Expected a supported object-root JSON Schema";

/** By how what core says begins. What follows can be the author's. */
const faults: readonly (readonly [start: string, fault: readonly [code: string, message: string]])[] = [
  ["Invalid pinned input", ["invalid_pins", "The fixed arguments do not fit what the target takes"]],
  ["Incompatible tool", ["incompatible", "The target has another interface than this binding expects"]],
  ["Cyclic tool binding", ["cyclic", "What this binding leads to calls this task again"]],
  ["Tool not granted", ["not_granted", "The policy does not allow this binding"]],
  ["Missing or ambiguous tool", ["missing_tool", "The connection has no such tool"]],
  [schemaRefusal, unsupported],
  ["Tool source unavailable", unsupported],
];
const otherFault = ["refused_binding", "This binding cannot be used"] as const;

/** What is wrong with the schemas of a tool, and where. What core says of a listed tool leaves it out. */
function schemaFault(tool: HostTool) {
  try {
    compileContract(tool);
    return "";
  } catch (error) {
    return error instanceof QuasitError ? ". " + error.message.replace(schemaRefusal + ". ", "") : "";
  }
}

function noteFault({ findings }: TaskNotes, alias: string, said: string, tool: HostTool | undefined) {
  const [, [code, told]] = faults.find(([start]) => said.startsWith(start)) ?? ["", otherFault];
  const message = code === unsupported[0] && tool ? told + schemaFault(tool) : told;
  findings.push({ code, message, field: "tools", alias });
}

interface Known {
  readonly connections: Registered["connections"];
  readonly tasks: ReadonlyMap<string, TaskRevision>;
  readonly tools: ReadonlyMap<string, HostTool>;
  readonly interfaces: CheckedBindings["interfaces"];
  /** What `noteDifferences` answers. */
  readonly differing: ReadonlySet<string>;
}

function keepInterface(
  { interfaces }: Known,
  { target }: ProjectedBinding,
  contract: Contract,
  schemaTier?: SchemaTier,
) {
  const { input, output } = contract;
  interfaces.set(targetKey(target), { input, output, schemaTier });
}

/** Of a binding to a tool that could not be asked for. Without any interface it is left out, and nobody is blamed. */
function typesOfAssumed(known: Known, { notes, revision }: BoundTask, named: ProjectedBinding) {
  const { binding, target } = named;
  const found = assumption(named, known.connections);
  if (!found || !revision || target.kind !== "connection" || known.differing.has(targetKey(target))) {
    return undefined;
  }
  const check = checkAssumed(revision, named, found);
  if (check?.status === "failed") {
    noteFault(notes, binding.alias, check.message, found.tool);
  }
  if (check?.status !== "bound") {
    return undefined;
  }
  const { contract, schemaTier } = found.tool;
  const edge = { alias: binding.alias, connection: target.id, tool: target.tool };
  notes.unresolved.push({ ...edge, contract: interfaceDigest(contract), basis: found.basis });
  keepInterface(known, named, contract, schemaTier);
  return toolTypes(binding, check);
}

/** What the caller sees of one tool, or nothing if the binding does not hold or cannot be checked. */
function typesOf(known: Known, task: BoundTask, named: ProjectedBinding, check: BindingCheck | undefined) {
  const { binding, target } = named;
  const { target: name } = binding;
  const contract = known.tools.get(name)?.contract ?? known.tasks.get(name)?.manifest;
  // A task that was not prepared is no fault of its caller, which is told that it is blocked.
  if (!check || (target.kind === "task" && !contract)) {
    return undefined;
  }
  if (check.status === "unverified") {
    return typesOfAssumed(known, task, named);
  }
  if (check.status === "failed") {
    noteFault(task.notes, binding.alias, check.message, known.tools.get(name));
    return undefined;
  }
  if (contract) {
    keepInterface(known, named, contract, check.schemaTier);
  }
  return toolTypes(binding, check);
}

/** Check every binding as a run would bind it, a tool that nobody can ask for against what is assumed of it. */
export function checkAllBindings(registered: Registered, tasks: readonly BoundTask[]): CheckedBindings {
  const prepared = new Map(
    tasks.flatMap(({ notes, revision }) => (revision ? [[notes.member.id, revision] as const] : [])),
  );
  const registry = registryOf(registered);
  const checks = checkBindings({ ...registry, tasks: prepared });
  const tools = [...registry.tools, ...[...registry.listed.values()].flatMap(list => list ?? [])];
  const types: CheckedBindings["types"] = new Map();
  const interfaces: CheckedBindings["interfaces"] = new Map();
  const known = {
    connections: registered.connections,
    tasks: prepared,
    tools: new Map(tools.map(tool => [tool.contract.name, tool])),
    interfaces,
    differing: noteDifferences(tasks, registered.connections),
  };
  for (const task of tasks) {
    const { notes, named, isWhole } = task;
    const results = checks.get(notes.member.id) ?? [];
    const seen = named
      .map((one, index) => typesOf(known, task, one, results[index]))
      .filter(type => type !== undefined);
    if (isWhole && seen.length === named.length) {
      types.set(notes, seen);
    } else {
      notes.isPartial = true;
    }
  }
  return { types, interfaces };
}
