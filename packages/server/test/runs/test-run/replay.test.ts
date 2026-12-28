import { once } from "node:events";

import { expect, test, vi } from "vitest";

import type { Answer, JsonObject } from "@quasit/core";

import { serveMcp, text } from "../../../../driver-mcp/test/mcp-server.js";
import { serve } from "../../../../driver-mcp/test/server.js";
import { apiServer } from "../../support/api-workspace.js";
import { connectionSettings, settingsFile } from "../../support/server-workspace.js";

import { callsOf, finished } from "./workspace.js";

// Every run here starts TypeScript workers, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const typescript = (tools: string) =>
  `description: Replay task\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\ntools:\n${tools}`;

test("a run recorded from its trace replays with every service stopped and gives the same output", async () => {
  const lookups: JsonObject[] = [];
  const policy = await serveMcp([
    {
      definition: { name: "lookup", inputSchema: { type: "object", properties: { topic: { type: "string" } } } },
      call: args => {
        lookups.push(args);
        return text("Parcels are orders");
      },
    },
  ]);
  const crm = await serve((_, response) => {
    response.writeHead(201, { "content-type": "application/json" }).end('{"note":7}');
  });
  const files = {
    [settingsFile]: connectionSettings(
      `policy:\n  driver: mcp\n  url: ${policy.url}\ncrm:\n  driver: http\n  baseUrl: ${crm.origin}\n`,
    ),
    "tasks/support/handle/task.yaml": typescript("  - alias: route\n    target: support/route\n"),
    "tasks/support/handle/task.ts": "export default (input, { tools }) => tools.route(input);\n",
    "tasks/support/route/task.yaml": typescript(
      "  - alias: lookup\n    target: policy/lookup\n  - alias: note\n    target: crm/request\n",
    ),
    "tasks/support/route/task.ts": `export default async ({ topic }, { tools }) => {
  const policy = await tools.lookup({ topic });
  const note = await tools.note({ method: "POST", path: "/notes", body: { topic } });
  return { policy, note: note.json };
};
`,
  };
  const { port } = await apiServer(files);
  const body = { task: "support/handle", input: { topic: "parcel" } };
  const recorded = await finished(port, body);
  expect(recorded.run.status).toBe("succeeded");
  expect([lookups.length, crm.received.length]).toEqual([1, 1]);

  // Every call of a tool, with the input it received and the output it gave, becomes a recorded answer.
  const answers: Record<string, Answer[]> = {};
  for (const { start, end } of callsOf(recorded.events)) {
    if (start.revision === undefined) {
      (answers[start.name] ??= []).push({
        input: start.input?.value as JsonObject,
        output: end?.output?.value as JsonObject,
      });
    }
  }
  expect(Object.keys(answers).sort()).toEqual(["crm/request", "policy/lookup"]);

  await policy.stop();
  crm.server.closeAllConnections();
  crm.server.close();
  await once(crm.server, "close");

  const replayed = await finished(port, { ...body, test: { answers } });
  expect(replayed.run).toMatchObject({ status: "succeeded", test: true });
  const output = (events: typeof recorded.events) => events.findLast(event => event.type === "finished")?.output;
  expect(output(replayed.events)).toEqual(output(recorded.events));
  const modes = callsOf(replayed.events).map(({ start }) => [start.name, start.mode, start.unlisted]);
  expect(modes).toEqual([
    ["support/handle", undefined, undefined],
    ["support/route", undefined, undefined],
    ["policy/lookup", "pinned", true],
    ["crm/request", "pinned", undefined],
  ]);
  expect([lookups.length, crm.received.length]).toEqual([1, 1]);
});
