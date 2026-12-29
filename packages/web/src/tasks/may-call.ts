import type { Tool } from "../api/client.js";
import type { IconName } from "../controls/icons.js";
import type { Problem } from "../settings/document.js";

import type { TaskEntry } from "./entries.js";
import { callNode } from "./call-nodes.js";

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
  /** A task that does not load, so what running it does is not known. */
  readonly unloaded?: true;
  /** For a server's own tool, which has no page. */
  readonly builtIn?: true;
  /** A tool that may change something, whose line the design draws in amber. */
  readonly writes?: true;
  /** A tool of a connection that is broken or did not answer. */
  readonly broken?: true;
}

/**
 * What a task may call, one node per target in the manifest's order. A task reads as a prompt task or a task by its
 * driver, or as one that does not load. A tool reads or writes, a write unless `GET /contracts` shows it declared itself
 * read-only, built in for the server's own or with its connection's name, broken when the connection is unreachable or has a problem. A tool the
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
  return targets.map(target => callNode(target, { tasks, contracts, problems }));
}
