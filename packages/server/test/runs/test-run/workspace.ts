import { expect } from "vitest";

import type { JsonObject, RunEvent } from "@quasit/core";

import { serve } from "../../../../driver-mcp/test/server.js";
import { call, settledRun } from "../../support/api-workspace.js";
import { connectionSettings, settingsFile } from "../../support/server-workspace.js";

const typescript = (tools: string) =>
  `description: Test run task\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\ntools:\n${tools}`;

const binding = (alias: string, target: string, extra = "") => `  - alias: ${alias}\n    target: ${target}\n${extra}`;

/**
 * `support/flow` runs `support/sync`, which reads an item from the `catalog` connection and then writes a note about it
 * to the `crm` connection. Both are HTTP connections to stub servers that record every request.
 */
export async function syncWorkspace() {
  const catalog = await serve((_, response) => {
    response.writeHead(200, { "content-type": "application/json" }).end('{"id":1,"name":"parcel"}');
  });
  const crm = await serve((_, response) => {
    response.writeHead(201, { "content-type": "application/json" }).end('{"note":7}');
  });
  const files = {
    [settingsFile]: connectionSettings(
      `catalog:\n  driver: http\n  baseUrl: ${catalog.origin}\ncrm:\n  driver: http\n  baseUrl: ${crm.origin}\n`,
    ),
    "tasks/support/flow/task.yaml": typescript(binding("sync", "support/sync")),
    "tasks/support/flow/task.ts": "export default (input, { tools }) => tools.sync(input);\n",
    "tasks/support/sync/task.yaml": typescript(binding("read", "catalog/request") + binding("write", "crm/request")),
    "tasks/support/sync/task.ts": `export default async (input, { tools }) => {
  const item = await tools.read({ method: "GET", path: "/items/1" });
  const note = await tools.write({ method: "POST", path: "/notes", body: { item: item.json } });
  return { item: item.json, note: note.json };
};
`,
  };
  return { files, catalog, crm };
}

/** Lease and key-value tools, each called by name through `call`, and `hold`, which claims and waits on a gate. */
export function stateFiles(gate: string) {
  const kv = ["get", "set"].map(tool => binding(tool, "kv/" + tool, "    with: { namespace: notes }\n")).join("");
  return {
    [settingsFile]: connectionSettings(`gate:\n  driver: http\n  baseUrl: ${gate}\n`),
    "tasks/call/task.yaml": typescript(binding("claim", "lease/claim") + kv),
    "tasks/call/task.ts": `export default async ({ calls }, { tools }) => {
  const outputs = [];
  for (const [tool, input] of calls) outputs.push(await tools[tool](input));
  return { outputs };
};
`,
    "tasks/hold/task.yaml": typescript(binding("claim", "lease/claim") + binding("wait", "gate/request")),
    "tasks/hold/task.ts": `export default async ({ key }, { tools }) => {
  const { claimed } = await tools.claim({ entries: [{ key }], ttlSeconds: 600 });
  await tools.wait({ method: "GET", path: "/" });
  return { claimed };
};
`,
  };
}

export const post = (port: number, body: object) => call(port, "POST", "/runs", JSON.stringify(body));

/** Start a run through the API and read it back once it has ended. */
export async function finished(port: number, body: object) {
  const started = await post(port, body);
  expect(started.status).toBe(202);
  const { runId } = started.json as { runId: string };
  const read = await settledRun(port, runId);
  return { runId, ...(read.json as { run: JsonObject & { status: string }; events: RunEvent[] }) };
}

/** The start and the finish of each call of a run, by target, in the order they started. */
export function callsOf(events: readonly RunEvent[]): { start: Started; end: Finished | undefined }[] {
  return events.flatMap(event => {
    if (event.type !== "started") {
      return [];
    }
    const end = events.find(other => other.type === "finished" && other.invocationId === event.invocationId);
    return [{ start: event, end: end?.type === "finished" ? end : undefined }];
  });
}

type Started = RunEvent & { type: "started" };
type Finished = RunEvent & { type: "finished" };
