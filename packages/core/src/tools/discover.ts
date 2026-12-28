import { addAbortListener } from "node:events";

import type { TaskRevision, ToolBinding } from "../task/manifest.js";
import { bindTools } from "../bind/tools.js";
import type { Deadline } from "../budget/deadline.js";
import { codes, QuasitError } from "../errors.js";
import type { JsonObject } from "../json.js";
import type { resolveTask } from "../task/resolve.js";
import type { CallModes } from "../test-run/plan.js";
import { unlistedTools } from "../test-run/unlisted.js";

import { namespace, type SourceRegistry, sourceTools, type ToolSource } from "./source.js";

type RunBindings = Parameters<typeof bindTools>[1];

type NeededSources = Map<string, { list: ToolSource["list"]; targets: Map<string, ToolBinding["expected"]> }>;

/** Walk every reachable binding, including branches that may never run. The binder reports cycles later. */
function needed(root: TaskRevision, { tasks, hosts }: RunBindings, sources: SourceRegistry) {
  const found: NeededSources = new Map();
  const reached = new Set([root]);
  for (const task of reached) {
    for (const { target, expected } of task.manifest.tools ?? []) {
      const child = tasks.get(target);
      const owner = namespace(target);
      const list = owner === undefined ? undefined : sources.get(owner);
      if (child) {
        reached.add(child);
      } else if (list && owner !== undefined && !hosts.has(target)) {
        addNeeded(found, owner, list, { target, expected });
      }
    }
  }
  return Array.from(found);
}

function addNeeded(
  found: NeededSources,
  owner: string,
  list: ToolSource["list"],
  { target, expected }: { target: string; expected: ToolBinding["expected"] },
) {
  const entry = found.get(owner) ?? { list, targets: new Map() };
  found.set(owner, entry);
  // The first contract any binding expects of the target. One that expects another fails to bind.
  entry.targets.set(target, entry.targets.get(target) ?? expected);
}

/** A source's own error can carry a URL or credential. Expose only its name and a stable code. */
async function ask(name: string, list: ToolSource["list"], deadline: Deadline<JsonObject>) {
  const { signal } = deadline;
  const stopped = Promise.withResolvers<never>();
  const listener = addAbortListener(signal, () => {
    stopped.reject(new Error("aborted"));
  });
  try {
    const tools = await Promise.race([list(signal), stopped.promise]);
    deadline.check();
    return sourceTools(name, tools);
  } catch {
    deadline.check();
    throw new QuasitError(codes.unavailable, "Tool source unavailable: " + name);
  } finally {
    listener[Symbol.dispose]();
  }
}

/** Ask each needed source once, concurrently, then bind the graph against this run's merged tools. */
export async function bindRun(
  root: ReturnType<typeof resolveTask>,
  run: RunBindings & { sources: SourceRegistry; modes?: CallModes | undefined },
  deadline: Deadline<JsonObject>,
) {
  deadline.check();
  const hosts = new Map(run.hosts);
  const listed = new Set<string>();
  const found = await Promise.all(
    needed(root.task, run, run.sources).map(([name, { list, targets }]) =>
      ask(name, list, deadline).catch((error: unknown) => unlistedTools(error, targets, run.modes)),
    ),
  );
  for (const tools of found) {
    for (const [name, tool] of tools) {
      hosts.set(name, tool);
      listed.add(name);
    }
  }
  // Each listed tool is inside its source's namespace.
  return bindTools(root, { ...run, hosts, origin: name => (listed.has(name) ? namespace(name) : undefined) });
}
