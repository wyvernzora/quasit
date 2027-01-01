import { expect, it } from "vitest";

import { engineEpoch } from "../../../../dist/durable/library.js";
import { binding } from "../../../support/check-workspace.js";
import { admittedAsking, askingProcess, askingTask, look, submit } from "../../../support/durable/asking-models.ts";
import { deskOf, hostedDatabase, hostedOutput, patience, scriptOf, startRun } from "../../../support/durable/hosted.ts";
import { modelServer, type Reply, sentinels } from "../../../support/durable/model-server.ts";
import { everything, treesOf } from "../../../support/durable/tree-reading.ts";

import { tokens } from "./facts.js";

const files = {
  ...askingTask,
  "tasks/jobs/root/task.yaml": askingTask["tasks/jobs/root/task.yaml"] + binding("help", "jobs/child"),
  ...scriptOf("jobs/child", "return { helped: true };"),
};
const twice: Reply = { calls: [look, look] };
const help: Reply = { call: "help", input: {} };

/** A run of an agent that calls a tool and a task, under way on a host, with what reads its tree. */
async function started(...replies: Reply[]) {
  const stored = await hostedDatabase();
  const desk = await deskOf({ look: "seen" });
  const provider = await modelServer(...replies);
  const host = () => askingProcess(stored, desk, provider);
  const server = await host();
  const run = await admittedAsking(stored, desk, files);
  await startRun(server, run);
  const readTree = await treesOf(stored.database);
  const read = () => readTree({ id: run.id, epoch: engineEpoch }, everything);
  return { id: run.id, provider, host, server, read };
}

const time = expect.any(Number) as number;
const spent = (input: number, output: number) => ({ ...tokens(input, output), cacheWrite1h: 0 });
const used = spent(10, 5);
const input = { note: "sentinel-input" };
const seen = { content: [{ type: "text", text: "seen" }] };

const asked = (...calls: [id: string, name: string, args: object][]) => ({
  ...{ role: "assistant", at: time, stopReason: "toolUse", usage: used },
  content: calls.map(([id, name, args]) => ({ type: "toolCall", id, name, arguments: args })),
});
const answered = (callId: string, name: string, text: unknown, isError = false) => ({
  ...{ role: "tool", at: time, callId, name, text, isError },
});
const turn = (index: number, ...messages: object[]) => ({
  ...{ kind: "turn", index, attempt: index, at: time, messages: { value: messages } },
});
const called = (path: string, callId: string, name: string, more: object) => ({
  ...{ kind: "invocation", path, callId, name, startedAt: time, status: "succeeded" },
  ...{ input: { value: {} }, retries: [], children: [], ...more },
});

const beginning = [
  turn(
    0,
    { role: "system", at: time, text: expect.stringContaining("Look, then answer.") as string },
    { role: "user", at: time, text: JSON.stringify(input) },
    asked(["toolu_1", "look", {}], ["toolu_1_1", "look", {}]),
    answered("toolu_1", "look", JSON.stringify(seen)),
    answered("toolu_1_1", "look", JSON.stringify(seen)),
  ),
  called("0/1", "toolu_1", "desk/look", { driver: "mcp", output: { value: seen } }),
  called("0/2", "toolu_1_1", "desk/look", { driver: "mcp", output: { value: seen } }),
];

it("the tree of a run has its calls, what its agent said and what each request used, in their order", async () => {
  const { id, server, read } = await started(twice, help, submit({ done: "no" }), submit());
  await hostedOutput(server, id);
  const helped = { helped: true };
  const child = { driver: "typescript", finishedAt: time, output: { value: helped } };
  const sum = spent(40, 20);
  expect(await read()).toEqual({
    run: { id, rawStatus: "SUCCESS", status: "succeeded", createdAt: time, dequeuedAt: time, completedAt: time },
    incomplete: [],
    tree: {
      ...{ runId: id, task: "", startedAt: time, status: "succeeded", endedAt: time, usage: sum },
      calls: [
        {
          ...{ kind: "invocation", path: "0", name: "jobs/root", driver: "inference", startedAt: time },
          ...{ status: "succeeded", finishedAt: time, input: { value: input }, output: { value: { done: true } } },
          retries: [{ attempt: 3, at: time, reason: "validation" }],
          usage: sum,
          children: [
            ...beginning,
            turn(1, asked(["toolu_2", "help", {}]), answered("toolu_2", "help", JSON.stringify(helped))),
            called("0/4", "toolu_2", "jobs/child", child),
            turn(
              2,
              asked(["toolu_3", "submit_response", { done: "no" }]),
              answered("toolu_3", "submit_response", expect.any(String), true),
            ),
            turn(3, asked(["toolu_4", "submit_response", { done: true }])),
          ],
        },
      ],
    },
  });
});

it("the tree of a run that is cut off in a request says that its use is not known", async () => {
  const { id, provider, host, server, read } = await started(twice, "stays open");
  await expect.poll(() => provider.received.length, patience).toBe(2);
  const root = { path: "0", status: "unfinished", usage: { ...used, complete: false } };
  const children = [...beginning, turn(1)];
  const going = { status: "running", usage: { ...used, complete: false }, calls: [{ ...root, children }] };
  const active = await read();
  expect(active).toMatchObject({ run: { status: "running" }, incomplete: ["active"], tree: going });
  // Work that is under way is not missing.
  expect("tree" in active && active.tree).not.toHaveProperty("incomplete");
  await server.kill();
  const next = await host();
  await expect(next.ask("result", id)).rejects.toThrow("run_interrupted");
  const cut = await read();
  expect(cut).toMatchObject({
    run: { status: "interrupted" },
    incomplete: ["missing_end"],
    tree: { ...going, status: "interrupted", incomplete: true, calls: [{ ...root, incomplete: true, children }] },
  });
  for (const sentinel of [...sentinels, "uncertainEffect"]) {
    expect(JSON.stringify(cut)).not.toContain(sentinel);
  }
});
