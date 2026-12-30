import { once } from "node:events";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, vi } from "vitest";

import { type HostTool, ToolError } from "@quasit/core";

import { frameVersion } from "../../../dist/durable/frames/seal.js";
import { sealRecord } from "../../../dist/durable/sealed-record.js";
import { asAdmin } from "../../support/store/admin.ts";
import { builtRing } from "../../support/durable/built-ring.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { storedSteps } from "../../support/durable/recorded.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { recordedResult, restart, settled, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import { logged } from "../../support/durable/traces.ts";
import type { DurableWorker } from "../../support/durable/worker.ts";
import type { Handler } from "../../support/durable/world.ts";

const patience = { timeout: 10_000 };
const numbers = { type: "object", properties: { n: { type: "number" } }, additionalProperties: false };

/** The tools of a run: the first ends as the test says, and the second fails without an answer. */
function toolsEnding(execute: HostTool["execute"]) {
  const { contract } = toolOf("own/first");
  const first = vi.fn(execute);
  const second = vi.fn(() => Promise.reject(new Error("private")));
  const tools = [
    toolOf("own/first", { contract: { ...contract, output: numbers }, execute: first }),
    toolOf("own/second", { execute: second }),
  ];
  return { tools, first, second };
}

/** Start a run that waits between its two calls until it is let go. */
async function startWaiting(durable: DurableWorker, tools: HostTool[], maxBytes: number) {
  const gate = Promise.withResolvers<undefined>();
  const waiting = vi.fn();
  const root: Handler = async ({ call, signal, drained }) => {
    await settled(call("own_first", {}));
    waiting();
    await Promise.race([gate.promise, once(signal, "abort")]);
    const second = settled(call("own_second", {}));
    drained?.();
    await second;
    return {};
  };
  const { connections } = scripted({});
  const server = { connections, tools, policy: () => true, checkOwner: () => Promise.resolve() };
  const tasks = [taskOf("root", ["own/first", "own/second"])];
  const id = await startSourced(durable, server, tasks, { handlers: { root }, limits: { maxBytes } });
  const waits = (times: number) => expect.poll(() => waiting.mock.calls, patience).toHaveLength(times);
  await waits(1);
  const letGo = () => {
    gate.resolve(undefined);
  };
  return { id, waits, letGo };
}

const ends = {
  "an output": { execute: () => Promise.resolve({ n: 1 }), chargedBytes: 7 },
  "an output outside the contract": { execute: () => Promise.resolve({ other: "ééé" }), chargedBytes: 18 },
  "a reported text": { execute: () => Promise.reject(new ToolError("ééé")), chargedBytes: 6 },
} satisfies Record<string, { execute: HostTool["execute"]; chargedBytes: number }>;

durableTest.for(Object.entries(ends))(
  "a run taken up between two calls spends what %s cost, to the byte",
  async ([, { execute, chargedBytes }], { durable }) => {
    // The root's input, that of the first call and its cost, then the input of the second.
    const taken = 2 + 2 + chargedBytes + 2;
    for (const [maxBytes, seconds] of [
      [taken - 1, 0],
      [taken, 1],
    ] as const) {
      const steps = [];
      for (const isRestarted of [false, true]) {
        const { tools, first, second } = toolsEnding(execute);
        const { id, waits, letGo } = await startWaiting(durable, tools, maxBytes);
        const saved = await storedSteps(durable.database, id);
        expect(saved).toHaveLength(4);
        expect(await recordedResult(id)).toMatchObject({ chargedBytes });
        if (isRestarted) {
          await restart(durable);
          await waits(2);
          expect(await storedSteps(durable.database, id)).toEqual(saved);
        }
        letGo();
        // The second call or the root's own output is over the limit.
        await expect(durable.runs().result(id)).rejects.toThrow("limit");
        expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, seconds]);
        const all = await storedSteps(durable.database, id);
        expect(all.slice(0, 4)).toEqual(saved);
        steps.push(all.map(([number, name]) => [number, String(name).replace(/:[^:]*$/, "")]));
      }
      expect(steps[1]).toEqual(steps[0]);
    }
  },
);

/** Put another body in place of the one that the run has saved of its first call, sealed as its own would be. */
async function forge(database: string, id: string, body: object) {
  const [, , , result] = (await DBOS.listWorkflowSteps(id)) ?? [];
  const head = { kind: "result", path: "0/0", version: frameVersion };
  const sealing = { keys: builtRing, maxBytes: 10_000 };
  const sealed = await sealRecord(JSON.stringify({ ...head, body }), { lineage: id, ...head }, sealing);
  const inText = (text: unknown) => JSON.stringify(text).slice(1, -1);
  const { rowCount } = await asAdmin(
    `UPDATE dbos.operation_outputs SET output = replace(output, $1, $2)
      WHERE workflow_uuid = $3 AND function_id = 3 AND strpos(output, $1) > 0`,
    database,
    [inText(result?.output), inText(sealed), id],
  );
  expect(rowCount).toBe(1);
}

const mismatch = '"code":"replay_mismatch"';

durableTest.for([
  ["is missing", { chargedBytes: undefined }, "record_invalid", '"code":"record_invalid"'],
  ["is negative", { chargedBytes: -7 }, "record_invalid", '"code":"record_invalid"'],
  ["is not that of its output", { chargedBytes: 8 }, "internal", mismatch],
  ["is over the limit", { status: "failed", error: "invalid", message: "", chargedBytes: 5000 }, "internal", mismatch],
] as const)("a run whose saved charge %s ends before its next call", async ([, change, stored, line], { durable }) => {
  const { tools, first, second } = toolsEnding(ends["an output"].execute);
  const { id, letGo } = await startWaiting(durable, tools, 1000);
  const body = "status" in change ? { ...change, at: 1 } : { ...(await recordedResult(id)), ...change };
  const log = await logged(async () => {
    await durable.runs().close(0);
    await durable.launch();
    await forge(durable.database, id, body);
    durable.runs().ready();
    letGo();
    await expect(durable.runs().result(id)).rejects.toThrow(stored);
  });
  expect(log).toContain(line);
  expect([first.mock.calls.length, second.mock.calls.length]).toEqual([1, 0]);
  expect(await storedSteps(durable.database, id)).toHaveLength(4);
});
