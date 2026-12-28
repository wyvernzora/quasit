import type { OverlaidSnapshot } from "@quasit/catalog";
import {
  type BindingCheck,
  checkBindings,
  type BindingChecks,
  codes,
  namespace,
  type TaskRevision,
  type ToolBinding,
} from "@quasit/core";
import type { CheckTask, ToolTypes } from "@quasit/driver-typescript";

import { type Diagnostic, yamlPositions } from "./diagnostics.js";

/** A binding that could not be checked, because its target's connection could not be asked. */
export interface Unverified {
  readonly file: string;
  readonly alias: string;
  readonly target: string;
}

/** A TypeScript task to type-check, where its files lie and the bindings its types name. */
export interface TypedTask {
  readonly directory: string;
  readonly job: CheckTask;
  readonly at: ReturnType<typeof yamlPositions>;
}

/** The text of the file `file` of the task `name`, or empty when the task has none. */
export const text = (snapshot: OverlaidSnapshot, name: string, file: string) =>
  snapshot.files.get(name)?.find(entry => entry.name === file)?.text ?? "";

/** What a caller sees of a binding: the target's contract once it binds, and nothing known otherwise. */
function toolTypes({ alias, with: pins = {} }: ToolBinding, check: BindingCheck | undefined): ToolTypes {
  if (check?.status !== "bound") {
    return { alias, description: "" };
  }
  const { description, input, output } = check.contract;
  return { alias, description, input, output, pinned: Object.keys(pins) };
}

interface ToolFindings {
  readonly diagnostics: Diagnostic[];
  readonly unverified: Unverified[];
  readonly broken: ReadonlySet<string>;
}

/** Where a binding is written: its task's `task.yaml`, the positions in it, and its index in `tools`. */
interface ToolPlace {
  readonly file: string;
  readonly at: ReturnType<typeof yamlPositions>;
  readonly index: number;
}

function recordTool(findings: ToolFindings, place: ToolPlace, tool: ToolBinding, result: BindingCheck | undefined) {
  const { diagnostics, unverified, broken } = findings;
  const { file, at, index } = place;
  const { alias, target } = tool;
  const owner = namespace(target);
  if (result?.status === "unverified" && owner !== undefined && broken.has(owner)) {
    const message = "Tool source unavailable: " + owner;
    diagnostics.push({ file, ...at(["tools", index]), code: codes.unavailable, message });
    return;
  }
  if (result?.status === "unverified") {
    unverified.push({ file, alias, target });
  }
  if (result?.status !== "failed") {
    return;
  }
  const { code, message, pin } = result;
  diagnostics.push({ file, ...at(["tools", index, ...(pin ? ["with"] : [])]), code, message });
}

/**
 * Check every binding of a loaded workspace as a run would bind it. A binding that fails is a diagnostic at its entry
 * of `tools` in `task.yaml`, or at its `with` when a pin is at fault, and so is one to a tool of a `broken` connection,
 * which fails as a run's does. Each TypeScript task is returned for type-checking.
 */
export function checkWorkspaceTasks(
  snapshot: OverlaidSnapshot,
  bindings: Omit<BindingChecks, "tasks">,
  broken: ReadonlySet<string> = new Set(),
) {
  const { tasks, directories } = snapshot;
  const checks = checkBindings({ ...bindings, tasks });
  const diagnostics: Diagnostic[] = [];
  const unverified: Unverified[] = [];
  const findings = { diagnostics, unverified, broken };
  const typed: TypedTask[] = [];
  for (const [name, task] of tasks) {
    const directory = directories.get(name) ?? name;
    const file = directory + "/task.yaml";
    const at = yamlPositions(text(snapshot, name, "task.yaml"));
    const results = checks.get(name) ?? [];
    const tools = task.manifest.tools ?? [];
    tools.forEach((tool, index) => {
      recordTool(findings, { file, at, index }, tool, results[index]);
    });
    if (isTypeScript(task)) {
      const types = tools.map((binding, index) => toolTypes(binding, results[index]));
      const { input, output } = task.manifest;
      typed.push({ directory, at, job: { source: text(snapshot, name, "task.ts"), input, output, tools: types } });
    }
  }
  return { diagnostics, unverified, typed };
}

const isTypeScript = (task: TaskRevision) => task.manifest.driver === "typescript";
