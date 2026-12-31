import { expect, it, vi } from "vitest";

import { codes, type JsonObject, ReplayError, type TaskLimits } from "@quasit/core";

import { limited } from "../support/journal-world.js";
import {
  attempt,
  attemptOn,
  chargesOf,
  ending,
  hostTool,
  type JournalRecord,
  memoryJournal,
  type World,
} from "../support/journal.js";
import { doubled } from "../support/nested.js";
import { costing, inTurn, type Notes, repeated, told, toolBindings } from "../support/repeating.js";
import { type Handler, task } from "../support/test-run.js";

const bindTo = (...names: string[]) => names.map(name => ({ alias: name, target: name }));

// The root's input, those of its four calls and what these cost.
const spent = 2 + 4 * 2 + 7 + 6 + 18;

it.each<[string, unknown, number, string]>([
  // It costs one byte, and breaks the contract of its tool once it is let through.
  ["one byte", 0, 1, codes.invalid],
  ["two bytes", {}, 2, codes.tool],
])("refuses the same next call of %s where the calls before it used up the limit", async (_, input, bytes, error) => {
  const kinds = ["answers", "reports", "breaks", "fails"];
  const root = inTurn(...kinds.map((name): [string, JsonObject] => [name, {}]), ["fails", input as JsonObject]);
  const within = (maxBytes: number) =>
    repeated(({ ran }) => ({
      revisions: [task("root", toolBindings)],
      handlers: { root },
      tools: costing(ran),
      limits: { maxBytes },
    }));
  for (const left of [0, bytes - 1]) {
    const refused = await within(spent + left);
    expect(refused.ran).toEqual(kinds);
    expect(chargesOf(refused.records).at(-1)).toMatchObject({ path: "0/4", error: codes.limit, chargedBytes: 0 });
    expect(refused.end).toEqual({ error: "QuasitError", message: "Task failed: root" });
  }
  const admitted = await within(spent + bytes);
  expect(admitted.ran).toEqual(error === codes.tool ? [...kinds, "fails"] : kinds);
  expect(chargesOf(admitted.records).at(-1)).toMatchObject({ path: "0/4", error, chargedBytes: 0 });
  // The root answers in two bytes, for which there is no room.
  expect((await within(spent + bytes + 2)).end).toEqual({ output: {} });
});

const levels = [
  task("root", [...toolBindings, ...bindTo("mid", "other")]),
  task("mid", bindTo("leaf")),
  task("leaf", toolBindings),
  task("other"),
];
const levelHandlers = {
  root: inTurn(["mid", {}], ["other", {}], ["answers", {}]),
  mid: inTurn(["leaf", {}]),
  leaf: inTurn(["answers", {}]),
};
const plan = { live: ["t/*"], answers: { other: [{ output: { n: 1 } }] } };

// Each task's input and output take 2 bytes, and so does the input of `answers`, which costs 7.
it.each([
  ["root", "0", 39],
  ["mid", "0/0", 17],
  ["leaf", "0/0/0", 13],
  // A test run answers it with 7 bytes, which its own limit holds as well.
  ["other", "0/1", 9],
  // Each limit evaluates the run again from every point between two calls, which takes a slow machine over the default.
])("ends %s the same under each limit around what it takes", { timeout: 20_000 }, async (name, path, taken) => {
  // A task that runs ends with an output of 2 bytes, so three short is one short of the last answer.
  for (const maxBytes of [taken - 3, taken - 2, taken - 1, taken]) {
    const revisions = levels.map(one => (one.manifest.name === name ? limited(one, { maxBytes }) : one));
    const { records } = await repeated(({ ran }) => ({ revisions, handlers: levelHandlers, tools: costing(ran) }), {
      test: plan,
    });
    const end = records.findLast(one => (JSON.parse(one.name) as { path: string }).path === path);
    const { status } = JSON.parse(end?.body ?? "") as { status: string };
    expect([maxBytes, status]).toEqual([maxBytes, maxBytes < taken ? "failed" : "succeeded"]);
  }
});

it("ends every task above an output that counts more bytes than a number can", async () => {
  const revisions = [task("root", bindTo("child")), task("child", [{ alias: "large", target: "t/large" }])];
  const handlers = { root: inTurn(["child", {}]), child: inTurn(["large", {}]) };
  const limits = { maxBytes: Number.MAX_SAFE_INTEGER };
  const large = hostTool("t/large", () => Promise.resolve(doubled(60)));
  const { end } = await repeated(() => ({ revisions, handlers, tools: [large], limits }));
  expect(end).toEqual({ error: "QuasitError", message: "Task failed: root" });
});

/** An attempt whose journal has `body` as the saved result of the root's first call, as an object of any kind. */
function attemptWith(world: World, saved: readonly JournalRecord[], body: object) {
  const memory = memoryJournal(saved);
  const journal: typeof memory = {
    ...memory,
    record: (position, ...rest) => (position === 3 ? Promise.resolve(body as never) : memory.record(position, ...rest)),
  };
  return attemptOn(world, journal);
}

type Change = (body: { chargedBytes?: unknown; output?: unknown; errorText?: unknown }) => object;
const charged =
  (chargedBytes: unknown): Change =>
  body => ({ ...body, chargedBytes });

it.each<[string, string, Change]>([
  ["is missing", "answers", body => ({ ...body, chargedBytes: undefined })],
  ["is negative", "breaks", charged(-18)],
  ["is no whole number", "breaks", charged(0.5)],
  ["is not that of the output", "answers", charged(8)],
  ["is nothing for an output", "answers", charged(0)],
  ["is for an output that is not JSON", "answers", body => ({ ...body, output: { n: () => 1 } })],
  ["is not that of the reported text", "reports", charged(3)],
  ["is over the limit where the call did not end so", "breaks", charged(100_000)],
  ["is within the limit where the call ended so", "fails", body => ({ ...body, error: codes.limit, chargedBytes: 5 })],
])("stops before the next call when what a saved result was charged %s", async (_, name, change) => {
  const made = ({ ran }: Pick<Notes, "ran">) => ({
    revisions: [task("root", toolBindings)],
    handlers: { root: inTurn([name, {}], ["fails", {}]) },
    tools: costing(ran),
    limits: { maxBytes: 1000 },
  });
  const first = attempt(made({ ran: [] }));
  await first.result;
  const saved = first.journal.records.slice(0, 4);
  const body = change(JSON.parse(saved[3]?.body ?? "") as object);
  const ran: string[] = [];
  const again = attemptWith(made({ ran }), saved, body);
  const end = await ending(again.result);
  await again.settled;
  expect(end).toBeInstanceOf(ReplayError);
  expect((end as Error).message).toBe("What a saved result was charged is not what its call costs: result of 0/0");
  expect(ran).toEqual([]);
});

it("goes on after a limit that took no bytes, though there was room for more", async () => {
  const made = (ran: string[]) => ({
    revisions: [task("root", toolBindings)],
    handlers: { root: inTurn(["breaks", {}], ["fails", {}]) },
    tools: costing(ran),
  });
  const first = attempt(made([]));
  await first.result;
  const saved = first.journal.records.slice(0, 4);
  const ran: string[] = [];
  const again = attemptWith(made(ran), saved, { status: "failed", error: codes.limit, message: "", chargedBytes: 0 });
  await expect(again.result).resolves.toEqual({});
  expect(ran).toEqual(["fails"]);
});

/** Calls `alias`, and then notes how that ended and what the root has left. */
const leaving =
  (seen: unknown[], alias: string): Handler =>
  async context => {
    const end = await told(context.call(alias, {}));
    seen.push({ end, maxBytes: context.limits.maxBytes });
    return {};
  };

it("takes the same again for an output that the tool's schema cannot be asked about", async () => {
  const throws = hostTool("t/throws", () => Promise.resolve({ valueOf: 1 } as never));
  const output = { type: "object", const: { valueOf: 1 } };
  const { seen, records } = await repeated(({ seen }) => ({
    revisions: [task("root", [{ alias: "throws", target: "t/throws" }])],
    handlers: { root: leaving(seen, "throws") },
    tools: [{ ...throws, contract: { ...throws.contract, output } }],
    limits: { maxBytes: 100 },
  }));
  expect(chargesOf(records)).toEqual([{ path: "0/0", status: "failed", error: codes.internal, chargedBytes: 13 }]);
  expect(seen).toEqual([{ end: "Call failed", maxBytes: 100 - 2 - 2 - 13 }]);
});

const mostBytes = 67_108_864;
const answeredOther = (seen: unknown[], limits: Partial<TaskLimits>): World => ({
  revisions: [task("root", bindTo("other")), limited(task("other"), limits)],
  handlers: { root: leaving(seen, "other") },
});

it("charges the caller of an answered task for an answer that only the task's own limit cannot hold", async () => {
  const { seen, records } = await repeated(({ seen }) => answeredOther(seen, { maxBytes: 8 }), { test: plan });
  expect(chargesOf(records)).toEqual([{ path: "0/0", status: "failed", error: codes.limit, chargedBytes: 7 }]);
  expect(seen).toEqual([{ end: "Exceeded maxBytes", maxBytes: mostBytes - 2 - 2 - 7 }]);
});

it("takes the same again for an answer whose task ran out of time, before or after it was charged", async () => {
  const charges = new Set<number | undefined>();
  const evaluate = async (saved: readonly JournalRecord[], late = Infinity) => {
    const now = performance.now.bind(performance);
    let reads = 0;
    const seen: unknown[] = [];
    // The run reads the clock again and again, and finds it past the answered task's deadline from one of these on.
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now() + (++reads > late ? 2000 : 0));
    const { result, journal } = attempt(answeredOther(seen, { timeoutMs: 1000 }), saved, { test: plan });
    const end = await ending(result);
    clock.mockRestore();
    return { end, seen, records: journal.records };
  };
  for (let late = 0; late < 40; late++) {
    const first = await evaluate([], late);
    const [charge] = chargesOf(first.records);
    if (charge?.error === codes.timeout) {
      charges.add(charge.chargedBytes);
    }
    const again = await evaluate(first.records);
    expect({ late, ...again }).toEqual({ late, ...first });
  }
  expect(charges).toEqual(new Set([0, 7]));
});
