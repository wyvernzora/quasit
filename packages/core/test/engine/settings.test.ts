import { expect, it } from "vitest";

import {
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  type Invocation,
  type JsonObject,
  type TaskLimits,
  type TaskRevision,
} from "@quasit/core";

const schema = { type: "object" };

function task(name: string, tools: { alias: string; target: string }[] = []): TaskRevision {
  return {
    revision: "v1",
    manifest: { name, driver: "test", description: name, input: schema, output: schema, tools },
    artifact: { version: 1, payload: {} },
  };
}

/** What one invocation saw: its remaining tool calls and whether its conversation is recorded. */
interface Seen {
  task: string;
  toolCalls: number;
  captured: boolean;
}

/**
 * An engine whose ceilings and conversation capture are functions over `now`. The root task `job` waits for the gate
 * its input names, then calls `inner`, and every invocation reports what it saw at that moment.
 */
function setup() {
  const now: { limits: Partial<TaskLimits>; capture: boolean } = { limits: {}, capture: false };
  const seen: Seen[] = [];
  const gates = new Map<string, PromiseWithResolvers<undefined>>();
  const look = (name: string, invocation: Invocation) => {
    const captured = invocation.recordMessage !== undefined;
    seen.push({ task: name, toolCalls: invocation.limits.maxToolCalls, captured });
  };
  const engine = createEngine({
    tasks: inMemoryCatalog([task("job", [{ alias: "next", target: "inner" }]), task("inner")]),
    drivers: {
      test: {
        versions: [1],
        open: (_, { name }, invocation) =>
          Promise.resolve({
            async run(input: JsonObject) {
              if (name === "inner") {
                look(name, invocation);
                return {};
              }
              const gate = Promise.withResolvers<undefined>();
              gates.set(input.gate as string, gate);
              await gate.promise;
              look(name, invocation);
              await invocation.call("next", {});
              return {};
            },
            dispose: () => Promise.resolve(),
          }),
        close: () => Promise.resolve(),
      },
    },
    policy: () => true,
    limits: () => now.limits,
    history: { store: inMemoryRunStore(), captureConversation: () => now.capture },
  });
  /** Resolves once the run waiting for `gate` has reached it. */
  async function waiting(gate: string) {
    for (let held = gates.get(gate); ; held = gates.get(gate)) {
      if (held) {
        return held;
      }
      await new Promise(resolve => setImmediate(resolve));
    }
  }
  return { engine, now, seen, waiting };
}

it("reads the ceilings and conversation capture as each run starts, and a run in flight keeps its own", async () => {
  const { engine, now, seen, waiting } = setup();
  now.limits = { maxToolCalls: 5 };
  const first = await engine.start("job", { gate: "first" });
  const held = await waiting("first");
  now.limits = { maxToolCalls: 7 };
  now.capture = true;
  const second = await engine.start("job", { gate: "second" });
  (await waiting("second")).resolve(undefined);
  await second.result;
  held.resolve(undefined);
  await first.result;
  expect(seen).toEqual([
    { task: "job", toolCalls: 7, captured: true },
    { task: "inner", toolCalls: 6, captured: true },
    { task: "job", toolCalls: 5, captured: false },
    { task: "inner", toolCalls: 4, captured: false },
  ]);
});
