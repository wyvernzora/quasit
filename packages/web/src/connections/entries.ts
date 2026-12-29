import type { Connection, Tool } from "@quasit/api";

import type { ContractsAnswer } from "../tasks/may-call.js";
import type { Settings } from "../settings/document.js";
import { shortName } from "../tasks/sets.js";
import type { TaskEntry } from "../tasks/entries.js";

/**
 * The connections of the settings document, each a name and its entry, in the document's order. The entries are read
 * from the object's own keys only, so a name such as `__proto__` or `constructor` is a connection like any other.
 */
export const connectionsOf = (settings: Settings | undefined): readonly (readonly [string, Connection])[] =>
  Object.entries(settings?.connections ?? {});

/** The entry of the connection `name`, if the document holds one. */
export const connectionNamed = (settings: Settings | undefined, name: string) =>
  connectionsOf(settings).find(([each]) => each === name)?.[1];

const kinds = new Map([
  ["mcp", "MCP"],
  ["http", "HTTP"],
]);

/** A connection's kind in words: MCP or HTTP, or the driver's own name for one the page does not know. */
export const connectionKind = (driver: string) => kinds.get(driver) ?? driver;

/** The address a connection reaches: an MCP server's `url` or an HTTP API's `baseUrl`. */
export const connectionUrl = (entry: Connection) => (entry.driver === "mcp" ? entry.url : entry.baseUrl);

/** Whether a target is inside the namespace of the connection `name`, which `name-api/x` is not for `name`. */
export const inNamespace = (target: string, name: string) => target.startsWith(name + "/");

/** The tools `GET /contracts` lists that the connection `name` publishes. */
export const connectionTools = (contracts: ContractsAnswer, name: string): readonly Tool[] =>
  contracts.tools.filter(tool => tool.kind === "connection" && inNamespace(tool.name, name));

/** Whether a tool only reads: when its contract says so in so many words; any other tool counts as one that writes. */
export const readsOnly = (tool: Tool) => tool.readOnly === true;

/** The tools of the connection that `GET /contracts` names as listed with a contract that cannot be compiled. */
export const unusableTools = (contracts: ContractsAnswer, name: string) =>
  contracts.unusable.filter(target => inNamespace(target, name));

/** The tasks that bind a target `matches` picks, by their short names in the list's order. */
const binding = (tasks: readonly TaskEntry[], matches: (target: string) => boolean) =>
  tasks.filter(task => task.tools.some(tool => matches(tool.target))).map(task => shortName(task.name));

/** The tasks that bind a tool of the connection `name`. */
export const boundBy = (tasks: readonly TaskEntry[], name: string) =>
  binding(tasks, target => inNamespace(target, name));

/** The tasks that bind the tool `tool`. */
export const toolUsers = (tasks: readonly TaskEntry[], tool: string) => binding(tasks, target => target === tool);

/** The other connections of the document whose entries name the secret `secret`, by name. */
export const otherUsers = (settings: Settings | undefined, name: string, secret: string) =>
  connectionsOf(settings)
    .filter(([each, entry]) => each !== name && entry.auth?.secret === secret)
    .map(([each]) => each);
