import { expect, it } from "vitest";

import {
  codes,
  type HostTool,
  type JournalStep,
  type JsonObject,
  ReplayError,
  reportedError,
  ToolError,
} from "@quasit/core";

import { goOn, settledOf } from "../support/held.js";
import { limited } from "../support/journal-world.js";
import { attempt, ending, hostTool, type JournalRecord, only, outline, type World } from "../support/journal.js";
import { runTime } from "../support/run-time.js";
import { type Handler, task } from "../support/test-run.js";

import {
  chargesByPath,
  expectChargedOnce,
  expectEntries,
  expectIssueOrder,
  expectOwnAnswers,
} from "./observed-calls.js";

const pathOf = (id: unknown) => "0/" + String(id);
/** An object of 64 bytes, or four times as many for each step up. */
const sized = (id: number, step: number) => ({ id, text: "x".repeat(64 * 4 ** step - '{"id":0,"text":""}'.length) });
// Each size is over three times all smaller ones together, so if none is charged more than three times, no other mix of
// them has the same total.
const inputOf = (id: number) => sized(id, id);
const answerTo = (id: unknown) => sized(Number(id), Number(id) + 3);
const calls = [0, 1, 2].map(id => ({ path: pathOf(id), input: inputOf(id), answer: answerTo(id) }));

const caller = task("root", [{ alias: "a", target: "t/a" }]);

/** A source of these tools. Calls of them are made outside of the run. */
const sourceOf = (...tools: HostTool[]) => [{ name: "t", list: () => Promise.resolve(tools) }];

/** Evaluate a task that makes all of `calls` at once and waits for them, to the end of all of it. */
async function evaluate(saved: readonly JournalRecord[] = []) {
  const entered: string[] = [];
  const answers: JsonObject[] = [];
  const spent = { bytes: 0, toolCalls: 0 };
  const root: Handler = async invocation => {
    const before = invocation.limits;
    answers.push(...(await Promise.all(calls.map(({ input }) => invocation.call("a", input)))));
    const after = invocation.limits;
    spent.bytes = before.maxBytes - after.maxBytes;
    spent.toolCalls = before.maxToolCalls - after.maxToolCalls;
    return {};
  };
  const tool = hostTool("t/a", ({ id }) => {
    entered.push(pathOf(id));
    return Promise.resolve(answerTo(id));
  });
  const { result, settled, journal } = attempt(
    { revisions: [caller], handlers: { root }, sources: sourceOf(tool) },
    saved,
  );
  const end = await ending(result);
  await settled;
  return { end, entered, answers, spent, records: journal.records };
}

const stepOf = ({ name }: JournalRecord) => JSON.parse(name) as JournalStep;

/** The journal of a whole evaluation without its end, and with the steps of these calls alone. */
async function savedOf(...paths: string[]) {
  const { records } = await evaluate();
  return records.filter(record => {
    const { kind, path } = stepOf(record);
    return paths.includes(path) || (path === "0" && kind !== "close");
  });
}

it("enters none of the calls issued in one turn when the saved steps of one of them are of another call", async () => {
  const saved = await savedOf("0/1");
  const other = saved.map(record => ({ ...record, name: record.name.replace('"input":{"id":1,', '"input":{"id":9,') }));
  const differing = await evaluate(other);
  expectEntries(differing.entered, []);
  expect(differing.end).toBeInstanceOf(ReplayError);
});

it.each<[string, string[], string[]]>([
  ["nothing", [], ["0/0", "0/1", "0/2"]],
  ["the first call", ["0/0"], ["0/1", "0/2"]],
  ["a later call alone", ["0/1"], ["0/0", "0/2"]],
  ["the last call alone", ["0/2"], ["0/0", "0/1"]],
  ["every call", ["0/0", "0/1", "0/2"], []],
])("answers each call with its own answer and charges it once when %s is saved", async (_, paths, fresh) => {
  const { end, entered, answers, spent, records } = await evaluate(await savedOf(...paths));
  expect(end).toEqual({});
  expectIssueOrder(records, calls);
  expectOwnAnswers(answers, calls);
  expectEntries(entered, fresh);
  expectChargedOnce(records, spent, calls);
});

/** Evaluate `root`, each call of which that is entered waits until the test lets it go, whatever its signal says. */
function holding(
  world: Omit<World, "decorateEdge">,
  run: Parameters<typeof attempt>[2] = {},
  saved: readonly JournalRecord[] = [],
) {
  const held = new Map<string, () => void>();
  const entered: string[] = [];
  const decorateEdge: World["decorateEdge"] = (_caller, _binding, tool) => ({
    ...tool,
    execute: async (input, signal, _refuseStopped, issued) => {
      const path = issued?.path ?? "";
      entered.push(path);
      await new Promise<void>(letGo => held.set(path, letGo));
      return tool.execute(input, signal);
    },
  });
  const release = async (...paths: string[]) => {
    for (const path of paths) {
      held.get(path)?.();
      held.delete(path);
      await goOn();
    }
  };
  return { ...attempt({ ...world, decorateEdge }, saved, run), entered, held, release };
}

const answering = hostTool("t/a", ({ id }) => Promise.resolve(answerTo(id)));

it("enters nothing that has no place when its caller returns, and waits for the rest", async () => {
  const returned = Promise.withResolvers<JsonObject>();
  const root: Handler = ({ call }) => {
    for (const { input } of calls) {
      void call("a", input);
    }
    return returned.promise;
  };
  const revisions = [limited(caller, { maxConcurrency: 2 })];
  const run = holding({ revisions, handlers: { root }, sources: sourceOf(answering) });
  await goOn();
  returned.resolve({ early: true });
  expect(await settledOf(run)).toEqual([]);
  await run.release("0/0", "0/1");
  expect(run.entered).toEqual(["0/0", "0/1"]);
  expect(await ending(run.result)).toEqual({ early: true });
  expectIssueOrder(run.journal.records, calls);
  expect(chargesByPath(run.journal.records)).toEqual(
    calls.map(({ path }) => ({ path, status: "cancelled", error: codes.cancelled, chargedBytes: 0 })),
  );
});

/** What it answered or reported before changes with each call. */
function changing() {
  const answer: JsonObject = {};
  const failure = new ToolError("");
  return hostTool("t/a", ({ id }) => {
    Object.assign(answer, answerTo(id));
    failure.message = "no " + pathOf(id);
    return id === 1 ? Promise.reject(failure) : Promise.resolve(answer);
  });
}

it("settles calls that were entered together in the order they were issued, whichever ends first", async () => {
  async function observe(...order: string[]) {
    const heard: unknown[] = [];
    const root: Handler = async invocation => {
      const call = async (id: number) => {
        const answered = await invocation.call("a", inputOf(id)).then(answer => answer.id, reportedError);
        heard.push([answered, invocation.limits.maxBytes]);
      };
      // The first is followed by another call as soon as it is answered.
      await Promise.all([call(0).then(() => call(3)), call(1), call(2)]);
      return {};
    };
    const run = holding({ revisions: [caller], handlers: { root }, sources: sourceOf(changing()) });
    await goOn();
    expect(run.entered).toEqual(["0/0", "0/1", "0/2"]);
    await run.release(...order);
    await run.release("0/3");
    expect(await ending(run.result)).toEqual({});
    return { heard, entered: run.entered, records: run.journal.records };
  }
  const inOrder = await observe("0/0", "0/1", "0/2");
  expect(inOrder.heard.map(one => (one as unknown[])[0])).toEqual([0, "no 0/1", 2, 3]);
  const all = [...calls, { path: "0/3", input: inputOf(3), answer: answerTo(3) }];
  expectIssueOrder(inOrder.records, all);
  expect(await observe("0/2", "0/1", "0/0")).toEqual(inOrder);
});

it("gives the room for one answer to the call issued first, also if that ends last", async () => {
  const size = JSON.stringify(answerTo(0)).length;
  const root: Handler = async ({ call }) => ({ out: await Promise.all([call("a", { id: 0 }), call("a", { id: 0 })]) });
  const maxBytes = 2 * JSON.stringify({ id: 0 }).length + 2 * size;
  const world = { revisions: [limited(caller, { maxBytes })], handlers: { root }, sources: sourceOf(answering) };
  const run = holding(world);
  await goOn();
  expect(run.entered).toEqual(["0/0", "0/1"]);
  await run.release("0/1", "0/0");
  expect(await ending(run.result)).toMatchObject({ code: codes.limit });
  const { records } = run.journal;
  // The input of the root takes two bytes, so the second answer finds too little.
  expect(chargesByPath(records)).toEqual([
    { path: "0/0", status: "succeeded", chargedBytes: size },
    { path: "0/1", status: "failed", error: codes.limit, chargedBytes: size },
  ]);
  // Taken up again without its end, it is charged the same and enters nothing.
  const again = attempt(world, records.slice(0, -1));
  expect(await ending(again.result)).toMatchObject({ code: codes.limit });
  expect(again.journal.records).toEqual(records);
});

it.each([
  ["passed a limit", 20],
  ["returned", 10_000],
])("begins no call in a replay that had no place before the task %s", async (_, maxBytes) => {
  const root: Handler = ({ call }) => {
    const first = call("a", { id: 0 });
    void call("a", { id: 1 });
    return first;
  };
  const world = {
    revisions: [limited(caller, { maxBytes, maxConcurrency: 1 })],
    handlers: { root },
    sources: sourceOf(answering),
  };
  const run = holding(world);
  await goOn();
  await run.release("0/0");
  expect(run.entered).toEqual(["0/0"]);
  const end = await ending(run.result);

  const again = holding(world, {}, only(run.journal.records, 0, 1, 2, 3, 4));
  await goOn();
  expect(again.entered).toEqual([]);
  expect(await ending(again.result)).toEqual(end);
  expect(outline(again.journal.records)).toEqual(outline(run.journal.records));
});

const own = ["claim", "set"].map(name => hostTool("own/" + name, () => Promise.resolve({})));
const far = { alias: "a", target: "t/a" };
const bound = [
  far,
  { alias: "child", target: "child" },
  ...["claim", "set"].map(alias => ({ alias, target: "own/" + alias })),
];

it.each<[string, number, string[], string[][]]>([
  [
    "two places",
    2,
    ["a", "a", "a", "a"],
    [
      ["0/0", "0/1"],
      ["0/2", "0/3"],
    ],
  ],
  [
    "a lease and writes",
    8,
    ["claim", "a", "a", "set", "set", "a"],
    [["0/0"], ["0/1", "0/2"], ["0/3"], ["0/4"], ["0/5"]],
  ],
  ["a task that calls", 8, ["a", "child", "a", "a"], [["0/0"], ["0/1/0", "0/1/1"], ["0/2", "0/3"]]],
  ["a refused call that has one of three places", 3, ["a", "nothing", "a", "a"], [["0/0", "0/2"], ["0/3"]]],
])("enters together only what follows on no other, with %s", async (_, maxConcurrency, aliases, waves) => {
  const callingAll =
    (...names: string[]): Handler =>
    async ({ call }) => {
      await Promise.allSettled(names.map(alias => call(alias, { id: 0 })));
      return {};
    };
  const run = holding({
    revisions: [limited(task("root", bound), { maxConcurrency }), task("child", [far])],
    handlers: { root: callingAll(...aliases), child: callingAll("a", "a") },
    sources: sourceOf(answering),
    tools: own,
  });
  const seen: string[][] = [];
  await goOn();
  while (run.held.size > 0) {
    const wave = [...run.held.keys()];
    seen.push(wave);
    await run.release(...wave);
  }
  expect(seen).toEqual(waves);
  expect(await ending(run.result)).toEqual({});
});

it("begins nothing after a task whose time is over until all that it had begun has ended", async () => {
  const time = runTime(60_000);
  // The third is refused for its input once it begins, and the last has no place.
  const aliases = ["a", "a", "picky", "a"];
  const child: Handler = async ({ call }) => ({ out: await Promise.all(aliases.map(alias => call(alias, { id: 0 }))) });
  const taking = hostTool("t/picky", () => Promise.resolve({}));
  const picky = { ...taking, contract: { ...taking.contract, input: { type: "object", maxProperties: 0 } } };
  const root: Handler = async ({ call }) => {
    const code = await call("child", {}).catch((error: unknown) => (error as { code: string }).code);
    return { code, ...(await call("a", { id: 0 })) };
  };
  const tools = [far, { alias: "picky", target: "t/picky" }];
  const revisions = [task("root", bound), limited(task("child", tools), { timeoutMs: 100, maxConcurrency: 3 })];
  const world = { revisions, handlers: { root, child }, sources: sourceOf(answering, picky), tools: own };
  const run = holding(world, { clock: time.clock });
  await goOn();
  await time.pass(200);
  await run.release("0/0/0");
  expect(run.entered).toEqual(["0/0/0", "0/0/1"]);
  await run.release("0/0/1");
  expect(run.entered).toEqual(["0/0/0", "0/0/1", "0/1"]);
  await run.release("0/1");
  expect(await ending(run.result)).toMatchObject({ code: codes.timeout });
  expect(chargesByPath(run.journal.records).map(({ status, error }) => error ?? status)).toEqual([
    codes.timeout,
    codes.timeout,
    codes.cancelled,
    codes.cancelled,
    "succeeded",
  ]);
});

it("is over only once every call has ended that was entered before the host stopped it", async () => {
  const host = new AbortController();
  const root: Handler = async ({ call }) => ({ out: await Promise.all([call("a", { id: 0 }), call("a", { id: 1 })]) });
  const world = { revisions: [caller], handlers: { root }, sources: sourceOf(answering) };
  const run = holding(world, { signal: host.signal });
  await goOn();
  host.abort();
  await run.release("0/0");
  expect(await settledOf(run)).toEqual(["response", "result"]);
  await run.release("0/1");
  await run.settled;
  expect(chargesByPath(run.journal.records)).toEqual([]);
});
