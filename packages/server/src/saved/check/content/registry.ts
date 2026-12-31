import {
  type BindingChecks,
  codes,
  type Contract,
  type HostTool,
  QuasitError,
  sourceTools,
  type TaskDriver,
  type TaskRevision,
} from "@quasit/core";

import { RecordRefusal, refusalCodes } from "../../../durable/refusal.js";
import { toolPolicy } from "../../../engine/tools/policy.js";
import { type Executed, executionDigest } from "../../identity/digest.js";
import type { CheckJob, Interface, KnownBuiltin, KnownConnection, ToolInterface } from "../job.js";

import type { NamedBinding } from "./names.js";
import type { TaskNotes } from "./notes.js";
import type { ReadTask } from "./tasks.js";

/** Nothing here opens a task or calls a tool. */
const refuseUse = () => Promise.reject(new QuasitError(codes.internal, "A check executes nothing"));

const contractOf = (name: string, { description, input, output }: Interface): Contract => ({
  name,
  description,
  input,
  output,
});

/** A tool of a connection under the name that the connection has now. */
export const connectionTool = (connection: string, { tool, schemaTier, ...known }: ToolInterface): HostTool => ({
  contract: contractOf(`${connection}/${tool}`, known),
  ...(schemaTier && { schemaTier }),
  execute: refuseUse,
});

const builtinTools = (builtins: readonly KnownBuiltin[]): HostTool[] =>
  builtins.flatMap(({ name, known }) => (known ? [{ contract: contractOf(name, known), execute: refuseUse }] : []));

/** What the server of a connection lists now, or nothing if it could not be asked. */
const listedTools = ({ name, basis, tools }: KnownConnection): readonly [string, readonly HostTool[] | undefined] => [
  name,
  basis === "listed"
    ? [
        ...sourceTools(
          name,
          tools.map(tool => connectionTool(name, tool)),
        ).values(),
      ]
    : undefined,
];

const drivers = Object.fromEntries(
  ["typescript", "inference"].map((name): [string, TaskDriver] => [
    name,
    { versions: [1], open: refuseUse, close: () => Promise.resolve() },
  ]),
);

/** Nothing for a task whose bindings are too large together to be digested, which no run could use. */
function executionOf(executed: Executed, { findings }: TaskNotes) {
  try {
    return executionDigest(executed);
  } catch (error) {
    if (!(error instanceof RecordRefusal) || error.code !== refusalCodes.tooLarge) {
      throw error;
    }
    const message = "What the tools of this task fix and expect is too large together";
    findings.push({ code: "tools_too_large", message, field: "tools" });
    return undefined;
  }
}

/** The task as a run would have it. Its revision is of all that it executes under the present names. */
export function revisionOf({ notes, product }: ReadTask, named: readonly NamedBinding[]): TaskRevision | undefined {
  if (!product) {
    return undefined;
  }
  const { name, digest: authored } = notes.member;
  const { driver, artifact, contract, digest } = product;
  const tools = named.map(({ binding }) => binding);
  const revision = executionOf({ authored, product: digest, name, bindings: tools }, notes);
  return revision && { revision, manifest: { name, driver, ...contract, tools }, artifact };
}

/** The tools that bindings can lead to. No two of either list have one name. */
export type Registered = Pick<CheckJob, "builtins" | "connections">;

/** What a binding is held to, without the tasks. */
export const registryOf = ({ builtins, connections }: Registered) =>
  ({
    drivers,
    tools: builtinTools(builtins),
    listed: new Map(connections.map(listedTools)),
    policy: toolPolicy,
  }) satisfies Omit<BindingChecks, "tasks">;
