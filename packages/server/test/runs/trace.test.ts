import { expect, test, vi } from "vitest";

import type { RunEvent, TaskDriver } from "@quasit/core";
import { SUBMIT } from "@quasit/driver-inference";
import { createScriptedDriver } from "@quasit/driver-inference/scripted";

import { apiServer, call, settledRun } from "../support/api-workspace.js";
import { connectionSettings, echo, inference, settingsFile, withServer } from "../support/server-workspace.js";

// A run of a few calls starts several task workers, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** A parent that calls an inference child, then a tool a test run refuses. The child looks up once and submits twice. */
const files = {
  ...echo,
  "tasks/parent/task.yaml": [
    "description: Ask the child",
    "driver: typescript",
    "input: { type: object }",
    "output: { type: object }",
    "tools: [{ alias: ask, target: child }, { alias: tickets, target: tickets-api/request }]",
    "",
  ].join("\n"),
  "tasks/parent/task.ts": `export default async (input, { tools }) => {
  const answer = await tools.ask(input);
  await tools.tickets({ method: "GET", path: "/tickets" }).catch(() => undefined);
  return answer;
};
`,
  "tasks/child/task.yaml": [
    "description: Classify",
    "driver: inference",
    "model: faux/faux-1",
    "input: { type: object }",
    "output: { type: object, properties: { category: { type: string, enum: [order] } }, required: [category] }",
    "tools: [{ alias: lookup, target: echo }]",
    "",
  ].join("\n"),
  "tasks/child/task.md": "Classify it.\n",
  [settingsFile]: connectionSettings("tickets-api:\n  driver: http\n  baseUrl: http://127.0.0.1:9\n"),
};

const script = [
  { name: "lookup", arguments: { topic: "parcel" } },
  { name: SUBMIT, arguments: { category: "invalid" } },
  { name: SUBMIT, arguments: { category: "order" } },
];

/** The events of one type. */
const picked = <T extends RunEvent["type"]>(events: readonly RunEvent[], type: T) =>
  events.filter((event): event is Extract<RunEvent, { type: T }> => event.type === type);

// `call` holds each answer to the API document. This run gives that check an event of every type to hold.
test("a run's trace holds an event of every type, each with the members the API document gives it", async () => {
  const captured = withServer(files, { captureConversation: true });
  const { port } = await apiServer(captured, await createScriptedDriver(script));
  const body = { task: "parent", input: { id: 7 }, test: { answers: { echo: [{ output: { found: true } }] } } };
  const started = await call(port, "POST", "/runs", JSON.stringify(body));
  const { runId } = started.json as { runId: string };
  const { run, events } = (await settledRun(port, runId)).json as { run: object; events: RunEvent[] };

  expect(run).toMatchObject({ status: "succeeded", origin: "request", test: true });
  expect(picked(events, "started").map(({ name, mode, position }) => [name, mode, position])).toEqual([
    ["parent", undefined, 0],
    ["child", undefined, 0],
    ["echo", "mocked", 0],
    ["tickets-api/request", "refused", 1],
  ]);
  expect(picked(events, "started")[0]?.input).toEqual({ value: { id: 7 } });
  expect(picked(events, "message").map(({ message }) => message.role)).toEqual([
    "system",
    "user",
    "assistant",
    "tool",
    "assistant",
    "tool",
    "assistant",
    "tool",
  ]);
  expect(picked(events, "retry").map(({ reason }) => reason)).toEqual(["validation"]);
  const finished = picked(events, "finished");
  expect(finished.filter(({ usage }) => usage?.complete)).toHaveLength(1);
  expect(finished.find(({ status }) => status === "failed")).toMatchObject({
    error: "tool",
    errorText: expect.stringContaining("Refused in a test run") as string,
  });
  expect(events.at(-1)).toEqual({ type: "ended", at: expect.any(Number) as number, status: "succeeded" });
});

/** A parent of one slot that calls a task its input is too big for, then a model, then leaves two calls behind. */
const leaving = {
  "tasks/parent/task.yaml": [
    "description: Leave calls behind",
    "driver: typescript",
    "input: { type: object }",
    "output: { type: object }",
    "limits: { maxConcurrency: 1 }",
    "tools: [{ alias: small, target: small }, { alias: say, target: say }, { alias: hold, target: hold }]",
    "",
  ].join("\n"),
  "tasks/parent/task.ts": `export default async (input, { tools }) => {
  await tools.small({ text: "more than eight bytes" }).catch(() => undefined);
  await tools.say({});
  void tools.hold({}).catch(() => undefined);
  void tools.hold({}).catch(() => undefined);
  return {};
};
`,
  "tasks/small/task.yaml": inference("fake/say", "limits: { maxBytes: 8 }\n"),
  "tasks/small/task.md": "Say it.\n",
  "tasks/say/task.yaml": inference("fake/say"),
  "tasks/say/task.md": "Say it.\n",
  "tasks/hold/task.yaml": inference("fake/hold"),
  "tasks/hold/task.md": "Hold.\n",
};

/** A model that answers with text and does not count its output tokens, or under `fake/hold` never answers. */
const talking: TaskDriver = {
  versions: [1],
  close: () => Promise.resolve(),
  open: ({ payload }, _contract, invocation) =>
    Promise.resolve({
      async run() {
        if (payload.model === "fake/hold") {
          await new Promise((_, reject) => {
            invocation.signal.addEventListener("abort", () => {
              reject(new Error("Stopped"));
            });
          });
        }
        const content = [{ type: "text" as const, text: "It is an order." }];
        invocation.recordMessage?.({ role: "assistant", content, stopReason: "stop" });
        invocation.emit({ type: "usage", usage: { input: 3, complete: false } });
        return {};
      },
      dispose: () => Promise.resolve(),
    }),
};

test("a run's trace holds a model's text, a call that waited, a cancelled one and what was not recorded", async () => {
  const { port } = await apiServer(withServer(leaving, { captureConversation: true }), talking);
  const started = await call(port, "POST", "/runs", JSON.stringify({ task: "parent", input: {} }));
  const { runId } = started.json as { runId: string };
  const { events } = (await settledRun(port, runId)).json as { events: RunEvent[] };

  const calls = picked(events, "started").map(({ name, input, queuedAt }) => [name, !!input, queuedAt !== undefined]);
  expect(calls).toEqual([
    ["parent", true, false],
    ["small", false, false],
    ["say", true, false],
    ["hold", true, false],
    ["hold", true, true],
  ]);
  expect(picked(events, "message").map(({ message }) => message)).toEqual([
    { role: "assistant", content: [{ type: "text", text: "It is an order." }], stopReason: "stop" },
  ]);
  const finished = picked(events, "finished");
  expect(finished.map(({ status }) => status)).toEqual(["failed", "succeeded", "cancelled", "cancelled", "succeeded"]);
  expect(finished[1]?.usage).toEqual({ input: 3, complete: false });
});
