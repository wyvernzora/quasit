import type { Tool } from "../api/client.js";
import type { IconName } from "../controls/icons.js";
import type { Problem } from "../settings/document.js";

import { shortName } from "./sets.js";
import type { TaskEntry } from "./entries.js";

/**
 * What `GET /contracts` answers: every tool a run could call now, the connections that did not list theirs, and the
 * tools a connection listed whose contract cannot be compiled, which `tools` leaves out.
 */
export interface ContractsAnswer {
  readonly tools: readonly Tool[];
  readonly unreachable: readonly string[];
  readonly unusable: readonly string[];
}

/** One box of what a task may call: a target once however many aliases bind it. */
export interface CallNode {
  readonly target: string;
  /** A task by its short name, a tool by its full name. */
  readonly title: string;
  readonly sub: string;
  readonly icon: IconName;
  /** The task's page when the target is a task. */
  readonly task?: string;
  /** For a server's own tool, which has no page. */
  readonly builtIn?: true;
  /** A tool that may change something, whose line the design draws in amber. */
  readonly writes?: true;
  /** A tool of a connection that is broken or did not answer. */
  readonly broken?: true;
}

const namespaceOf = (target: string) => target.slice(0, Math.max(target.indexOf("/"), 0));

/** Whether the server lists a problem with a connection, under its entry of the settings. */
const connectionProblem = (problems: readonly Problem[], name: string) =>
  problems.some(
    ({ path }) => path === "/settings/connections/" + name || path.startsWith("/settings/connections/" + name + "/"),
  );

/**
 * What a task may call, one node per target in the manifest's order. A task reads as a prompt task or a task by its
 * driver. A tool reads or writes, a write unless `GET /contracts` shows it declared itself read-only, built in for the
 * server's own or with its connection's name, broken when the connection is unreachable or has a problem. A tool the
 * connection listed with a contract that cannot be compiled cannot be used, and one a broken connection did not list
 * is broken. Any other target that is no task and no tool of a connection that answered does not exist. Until the
 * contracts are read a tool's line is empty.
 */
export function mayCall(
  task: TaskEntry,
  tasks: readonly TaskEntry[],
  contracts: ContractsAnswer | undefined,
  problems: readonly Problem[],
): CallNode[] {
  const targets = [...new Set(task.tools.map(binding => binding.target))];
  return targets.map(target => {
    const called = tasks.find(entry => entry.name === target);
    if (called) {
      return {
        target,
        title: shortName(target),
        sub: called.driver === "inference" ? "Prompt task" : "Task",
        icon: "task",
        task: target,
      };
    }
    if (contracts === undefined) {
      return { target, title: target, sub: "", icon: "conn" };
    }
    const tool = contracts.tools.find(each => each.name === target);
    const namespace = namespaceOf(target);
    const unreachable = contracts.unreachable.includes(namespace);
    if (!tool && !unreachable) {
      const unusable = contracts.unusable.includes(target);
      if (!unusable && !connectionProblem(problems, namespace)) {
        return { target, title: target, sub: "Does not exist", icon: "broken" };
      }
      const sub = (unusable ? "Cannot be used, " : "Broken, ") + namespace;
      return { target, title: target, sub, icon: "conn", broken: true };
    }
    const writes = tool?.readOnly !== true;
    const verb = writes ? "Writes, " : "Reads, ";
    if (tool?.kind === "host") {
      return {
        target,
        title: target,
        sub: verb + "built in",
        icon: "cube",
        builtIn: true,
        ...(writes && { writes: true }),
      };
    }
    const broken = unreachable || connectionProblem(problems, namespace);
    return {
      target,
      title: target,
      sub: verb + namespace + (broken ? ", broken" : ""),
      icon: "conn",
      ...(writes && { writes: true }),
      ...(broken && { broken: true }),
    };
  });
}
