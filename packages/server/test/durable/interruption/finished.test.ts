import { expect, onTestFinished, vi } from "vitest";

import { openFrame } from "../../../dist/durable/frames/seal.js";
import { asAdmin } from "../../support/store/admin.ts";
import { builtRing } from "../../support/durable/built-ring.ts";
import { runsTime } from "../../support/durable/clock.ts";
import { cutOff } from "../../support/durable/closing.ts";
import type { Steps } from "../../support/durable/crafted.ts";
import { taskOf, toolOf } from "../../support/durable/graph.ts";
import { outline, patience, statusOf } from "../../support/durable/hosted.ts";
import { beforeStoring, gate } from "../../support/durable/library.ts";
import { interruptions } from "../../support/durable/recorded.ts";
import { scripted } from "../../support/durable/scripted.ts";
import { outputOfRun, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import type { Handler } from "../../support/durable/world.ts";

import { countLoads, type History, nothing, takenUp } from "./attempted.ts";

durableTest.for<[string, Handler, unknown]>([
  ["has answered", () => Promise.resolve({ answered: true }), { answered: true }],
  [
    "ran out of time",
    invocation => {
      runsTime.block(600_000);
      invocation.emit({ type: "progress", text: "on" });
      return Promise.resolve({});
    },
    "timeout",
  ],
])(
  "a run that a close cuts off once its root %s ends as that at the next launch",
  async ([, root, end], { durable }) => {
    const { database } = durable;
    onTestFinished(runsTime.reset);
    const held = gate();
    const { connections } = scripted({});
    const server = { connections, tools: [], policy: () => true, checkOwner: () => Promise.resolve() };
    const id = await startSourced(durable, server, [taskOf("root")], { handlers: { root }, disposing: held.pass });
    await expect.poll(held.come, patience).toBe(1);
    await expect.poll(async () => (await outline(database, id)).at(-1), patience).toBe("3 4:4:0:close");
    const steps = await outline(database, id);
    const { closed } = await cutOff(durable.runs());
    held.open();
    expect(await closed).toEqual({ status: "stopped" });
    expect(await statusOf(database, id)).toBe("PENDING");
    const loads = countLoads(id);
    await durable.launch();
    durable.runs().ready();
    const ended = outputOfRun(durable, id).catch((error: unknown) => (error as Error).message);
    expect(await ended).toEqual(end);
    expect(loads()).toBe(0);
    expect(held.come()).toBe(1);
    expect(await outline(database, id)).toEqual(steps);
    expect(await interruptions(database, id)).toEqual([]);
  },
);

durableTest(
  "a run cut off before the end of its root was saved, after a child ran out of time, is interrupted",
  async ({ durable }) => {
    const { database } = durable;
    onTestFinished(runsTime.reset);
    const execute = vi.fn(() => {
      runsTime.block(600_000);
      return Promise.resolve({});
    });
    const root: Handler = async ({ call }) => {
      const stopped = call("child", {}).catch(() => undefined);
      void call("other", {}).catch(() => undefined);
      await stopped;
      return { answered: true };
    };
    const child: Handler = ({ call }) => call("own_slow", {});
    const server = {
      connections: scripted({}).connections,
      tools: [toolOf("own/slow", { execute })],
      policy: () => true,
      checkOwner: () => Promise.resolve(),
    };
    const tasks = [taskOf("root", ["child", "other"]), taskOf("child", ["own/slow"]), taskOf("other")];
    const held = gate();
    beforeStoring("recordOperationResult", async step => {
      if (step === 9) {
        await held.pass();
      }
    });
    const id = await startSourced(durable, server, tasks, { handlers: { root, child } });
    await expect.poll(held.come, patience).toBe(1);
    const { closed } = await cutOff(durable.runs());
    held.open();
    expect(await closed).toEqual({ status: "stopped" });
    const steps = await outline(database, id);
    const loads = countLoads(id);
    await durable.launch();
    durable.runs().ready();
    await expect(durable.runs().result(id)).rejects.toThrow("run_interrupted");
    const mark = { reason: "timeout", position: 7, path: "0/0/0", count: 2 };
    expect(await interruptions(database, id)).toEqual([mark]);
    expect(loads()).toBe(0);
    expect(execute).toHaveBeenCalledOnce();
    expect(await outline(database, id)).toEqual(steps);
  },
);

const zeros = { zero: -0, of: [-0, 0] };

/** The result as the library keeps it, which no step does. */
const opened = (id: string, result: unknown) =>
  openFrame(result, { kind: "close", path: "0" }, { keys: builtRing, lineage: id, maxBytes: 1_000_000 });

durableTest.for<[string, History]>([
  ["at once", ({ task, enter, close }) => ({ 1: task("0"), 2: enter("0"), 3: close("0", zeros) })],
  [
    "after a child whose timeout it caught, a cancelled call and one refused for time",
    ({ task, enter, close, call, result, refusedTask }) => ({
      ...{ 1: task("0"), 2: enter("0"), 3: task("0/0"), 4: enter("0/0"), 5: close("0/0", "timeout") },
      ...{ 6: call("0/1"), 7: result("0/1", "cancelled"), 8: refusedTask("0/2"), 9: close("0/2", "timeout") },
      10: close("0", zeros),
    }),
  ],
])("a run whose root succeeded %s has that result, to the sign of a zero", async ([, history], { durable }) => {
  const { id, end, result, marks, isUntouched, made } = await takenUp(durable, history, { input: zeros });
  expect({ end, marks, isUntouched, made }).toEqual({ end: "succeeded", marks: [], isUntouched: true, made: nothing });
  expect(await opened(id, result)).toEqual({ at: 1_700_000_000_000, status: "succeeded", output: zeros });
});

durableTest.for<[string, string, History]>([
  [
    "failed on its own",
    "provider",
    ({ task, enter, close }) => ({ 1: task("0"), 2: enter("0"), 3: close("0", "provider") }),
  ],
  [
    "was cancelled",
    "cancelled",
    ({ task, enter, close }) => ({ 1: task("0"), 2: enter("0"), 3: close("0", "cancelled") }),
  ],
  [
    "failed before it was entered",
    "unavailable",
    ({ task, close }) => ({ 1: task("0"), 2: close("0", "unavailable") }),
  ],
])("a run whose root %s ends as %s, with nothing more", async ([, code, history], { durable }) => {
  const { id, end, marks, isUntouched, made, log } = await takenUp(durable, history);
  expect({ end, marks, isUntouched, made }).toEqual({ end: code, marks: [], isUntouched: true, made: nothing });
  const { rows } = await asAdmin("SELECT error FROM dbos.workflow_status WHERE workflow_uuid = $1", durable.database, [
    id,
  ]);
  expect(JSON.stringify(rows)).not.toContain("Ended as");
  expect(log).not.toContain('"level"');
});

/** Two children side by side, whose closes come one after the other. */
const whole: History = ({ task, enter, close }) => ({
  ...{ 1: task("0"), 2: enter("0"), 3: task("0/0"), 4: task("0/1"), 5: enter("0/0"), 6: enter("0/1") },
  ...{ 7: close("0/0", {}), 8: close("0/1", {}), 9: close("0", {}) },
});

/** Change what is stored of the run. The statement is given its ID. */
const changing =
  (...statements: string[]) =>
  (database: string) =>
  async (id: string) => {
    for (const statement of statements) {
      expect((await asAdmin(statement, database, [id])).rowCount).toBeGreaterThan(0);
    }
  };
const setNumber = (from: number, to: number) =>
  `UPDATE dbos.operation_outputs SET function_id = ${String(to)} WHERE workflow_uuid = $1 AND function_id = ${String(from)}`;
const digest = "split_part(function_name, ':', 5)";
const oneName = `UPDATE dbos.operation_outputs AS step SET function_name = replace(step.function_name, ${digest.replace("(", "(step.")},
    (SELECT ${digest} FROM dbos.operation_outputs WHERE workflow_uuid = $1 AND function_id = 5))
  WHERE workflow_uuid = $1 AND function_id = 7`;
const broken = `UPDATE dbos.operation_outputs SET output = replace(output, 'ciphertext\\":\\"', 'ciphertext\\":\\"AAAA')
  WHERE workflow_uuid = $1 AND function_id = 7`;
const without = (step: number) =>
  `DELETE FROM dbos.operation_outputs WHERE workflow_uuid = $1 AND function_id = ${String(step)}`;

const unreadable = { end: "record_unreadable", line: '"code":"record_unreadable"' };
const mismatch = (reason: string) => ({ end: "internal", line: `"code":"replay_mismatch"`, reason });
const misplaced = (what: string) => mismatch(`The saved steps are not those of one run at position ${what}`);

interface Untrue {
  readonly what: string;
  readonly history?: History;
  readonly change?: ReturnType<typeof changing>;
  readonly end: string;
  readonly line: string;
  readonly reason?: string;
}

durableTest.for<Untrue>([
  {
    what: "two steps changed places",
    change: changing(setNumber(7, 70), setNumber(8, 7), setNumber(70, 8)),
    ...unreadable,
  },
  { what: "a step has the name of another subject", change: changing(oneName), ...unreadable },
  { what: "a child's end was changed", change: changing(broken), ...unreadable },
  { what: "the root's entry is missing", change: changing(without(2)), ...misplaced("3: task-open of 0/0") },
  { what: "a child's end is missing", change: changing(without(7)), ...misplaced("9: task-close of 0") },
  {
    what: "a child is missing with all its steps",
    change: changing(without(3), without(5), without(7)),
    ...mismatch("The saved steps of a run that has ended are not all there"),
  },
  {
    what: "something was saved after the root's end",
    history: s => ({ ...whole(s), 10: s.task("0/2") }),
    ...misplaced("10: task-open of 0/2"),
  },
  {
    what: "a child is still open",
    history: ({ task, enter, close }) => ({ 1: task("0"), 2: enter("0"), 3: task("0/0"), 4: close("0", {}) }),
    ...misplaced("4: task-close of 0"),
  },
  {
    what: "the root succeeded without its entry",
    history: ({ task, close }) => ({ 1: task("0"), 2: close("0", {}) }),
    ...misplaced("2: task-close of 0"),
  },
])("a run whose root ended though $what has no result and no mark", async (given, { durable }) => {
  const { history = whole, change, end, line, reason = "" } = given;
  const run = await takenUp(durable, history, { ...(change && { change: change(durable.database) }) });
  expect(run).toMatchObject({ end, marks: [], isUntouched: true, made: nothing });
  expect(run.log).toContain(line);
  expect(run.log).toContain(reason);
});

durableTest.for([
  ["input", { target: "root", input: { zero: 0 } }],
  ["task", { target: "child", input: { zero: -0 } }],
  ["revision", { target: "root", input: { zero: -0 }, revision: "0".repeat(64) }],
] as const)("a run whose root has another %s than was admitted has no result", async ([, root], { durable }) => {
  const own = ({ task, enter, close }: Steps) => ({ 1: task("0"), 2: enter("0"), 3: close("0", {}) });
  const run = await takenUp(durable, own, { input: { zero: -0 }, root });
  expect(run).toMatchObject({ end: "internal", marks: [], isUntouched: true, made: nothing });
  expect(run.log).toContain('"code":"replay_mismatch"');
});
