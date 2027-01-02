import { filesystemCatalog } from "@quasit/catalog";
import { createEngine, type HostTool, type RunStore, type ToolPolicy } from "@quasit/core";
import { SUBMIT } from "@quasit/driver-inference";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { taskFormats } from "../../src/server/drivers.js";

const grants = [
  ["support/route-ticket", "get", "support/get-ticket"],
  ["support/route-ticket", "classify", "support/classify-message"],
  ["support/route-ticket", "route", "support/route-if-open"],
  ["support/classify-message", "lookup", "support/look-up-policy"],
  ["support/get-ticket", "read", "fixture/get-ticket"],
  ["support/look-up-policy", "read", "fixture/read-policy"],
  ["support/route-if-open", "write", "fixture/conditional-route"],
] as const;

const policy: ToolPolicy = ({ manifest }, binding, target) =>
  grants.some(
    ([name, alias, destination]) =>
      manifest.name === name &&
      manifest.driver === (name === "support/classify-message" ? "inference" : "typescript") &&
      binding.alias === alias &&
      binding.target === destination &&
      target.kind === (destination.startsWith("fixture/") ? "host" : "task"),
  );

const visible = new Set(["id", "version", "open", "category", "policy", "status", "queue", "applied"]);

/**
 * The scripted classifier of the ticket example: it calls `lookup`, submits an invalid category, then corrects it to
 * `order`.
 */
export const classifierSteps = [
  { name: "lookup", arguments: {} },
  { name: SUBMIT, arguments: { category: "invalid" } },
  { name: SUBMIT, arguments: { category: "order" } },
];

/**
 * Run the example through Pi with the fixture's host tools, a policy that grants only the example's bindings and a
 * capture policy that keeps only the fields the example names.
 */
export async function ticketEngine(
  workspace: string,
  store: RunStore,
  tools: readonly HostTool[],
  { maxSessions = 2, captureConversation = false } = {},
) {
  const inference = await createScriptedDriver(classifierSteps, { maxSessions });
  return createEngine({
    tasks: filesystemCatalog(taskFormats, workspace),
    drivers: { typescript: createTypeScriptDriver({ timeoutMs: 30000 }), inference },
    tools,
    policy,
    limits: { timeoutMs: 30000 },
    history: {
      store,
      captureConversation,
      canRead: () => true,
      capture: ({ path }) => path.length === 1 && visible.has(path[0] ?? ""),
    },
  });
}
