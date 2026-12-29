import type { Tool } from "@quasit/api";

import type { Problem } from "../settings/document.js";

import { shortName } from "./sets.js";
import { calledText, isUnloaded, type TaskEntry } from "./entries.js";
import type { CallNode, ContractsAnswer } from "./may-call.js";

const namespaceOf = (target: string) => target.slice(0, Math.max(target.indexOf("/"), 0));

/** Whether the server lists a problem with a connection, under its entry of the settings. */
const connectionProblem = (problems: readonly Problem[], name: string) =>
  problems.some(
    ({ path }) => path === "/settings/connections/" + name || path.startsWith("/settings/connections/" + name + "/"),
  );

/** What a target is looked up in. */
export interface Known {
  readonly tasks: readonly TaskEntry[];
  readonly contracts: ContractsAnswer | undefined;
  readonly problems: readonly Problem[];
}

export function callNode(target: string, { tasks, contracts, problems }: Known): CallNode {
  const called = tasks.find(entry => entry.name === target);
  if (called) {
    return {
      target,
      title: shortName(target),
      sub: calledText(called),
      icon: "task",
      task: target,
      ...(isUnloaded(called) && { unloaded: true }),
    };
  }
  if (contracts === undefined) {
    return { target, title: target, sub: "", icon: "conn" };
  }
  return toolNode(target, contracts, problems);
}

function toolNode(target: string, contracts: ContractsAnswer, problems: readonly Problem[]): CallNode {
  const tool = contracts.tools.find(each => each.name === target);
  const namespace = namespaceOf(target);
  const unreachable = contracts.unreachable.includes(namespace);
  if (!tool && !unreachable) {
    return unlistedNode(target, contracts, problems);
  }
  return listedNode(target, tool, unreachable || connectionProblem(problems, namespace));
}

/** A tool a connection listed, or one of a connection that did not answer. */
function listedNode(target: string, tool: Tool | undefined, broken: boolean): CallNode {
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
  return {
    target,
    title: target,
    sub: verb + namespaceOf(target) + (broken ? ", broken" : ""),
    icon: "conn",
    ...(writes && { writes: true }),
    ...(broken && { broken: true }),
  };
}

/** A target that is no tool a connection listed, of a connection that answered. */
function unlistedNode(target: string, contracts: ContractsAnswer, problems: readonly Problem[]): CallNode {
  const namespace = namespaceOf(target);
  const unusable = contracts.unusable.includes(target);
  if (!unusable && !connectionProblem(problems, namespace)) {
    return { target, title: target, sub: "Does not exist", icon: "broken" };
  }
  const sub = (unusable ? "Cannot be used, " : "Broken, ") + namespace;
  return { target, title: target, sub, icon: "conn", broken: true };
}
