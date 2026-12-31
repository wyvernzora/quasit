import { expect, it } from "vitest";

import { codes, type JsonObject, QuasitError, reportedError, type TaskLimits, ToolError } from "@quasit/core";

import {
  attempt,
  attemptOn,
  ending,
  hostTool,
  issuedAt,
  type JournalRecord,
  memoryJournal,
  serve,
} from "../support/journal.js";
import { family, limited, world } from "../support/journal-world.js";
import { type Handler, task } from "../support/test-run.js";

/** All that a task can tell of a failure. */
function describeFailure(error: unknown) {
  const { name, code, message } = error as QuasitError;
  return { isQuasitError: error instanceof QuasitError, name, code, message, text: reportedError(error) };
}

type Caught = ReturnType<typeof describeFailure>;

/** Calls these in turn, notes each failure in `caught`, and then takes the branch that the failures lead to. */
function branching(caught: Caught[], ...calls: [string, JsonObject][]): Handler {
  return async ({ call }) => {
    for (const [alias, input] of calls) {
      await call(alias, input).catch((error: unknown) => caught.push(describeFailure(error)));
    }
    return caught.some(({ text }) => text === "Try later") ? call("c", {}) : { branch: "none" };
  };
}

it("gives the task the same failure of a call when it repeats as when it was made", async () => {
  const live: Caught[] = [];
  const replayed: Caught[] = [];
  const calls: [string, JsonObject][] = [
    ["a", {}],
    ["b", {}],
    ["child", {}],
  ];
  const child: Handler = () => Promise.reject(new Error("private"));
  const report = () => Promise.reject(new ToolError("Try later"));
  const broken = () => Promise.reject(new Error("private"));
  const first = world({ root: branching(live, ...calls), child });
  const own = [hostTool("t/a", report), hostTool("t/b", broken)];
  const { result, journal } = attempt({ ...first, tools: [...own, ...(first.tools ?? []).slice(2)] });
  await expect(result).resolves.toEqual({ c: 1 });
  const again = world({ root: branching(replayed, ...calls), child });
  await expect(attempt(again, journal.records).result).resolves.toEqual({ c: 1 });
  expect(again.ran).toEqual([]);
  const failure = { isQuasitError: true, name: "QuasitError" };
  expect(live).toEqual([
    { ...failure, code: codes.tool, message: "Tool failed: a", text: "Try later" },
    { ...failure, code: codes.tool, message: "Tool failed: b", text: undefined },
    { ...failure, code: codes.internal, message: "Task failed: child", text: undefined },
  ]);
  expect(replayed).toEqual(live);
  expect(journal.records.map(({ body }) => body).join()).not.toMatch(/private|stack|cause/);
});

it("says that a lease was lost by a code of its own, and neither says nor records of which key", async () => {
  const live: Caught[] = [];
  const replayed: Caught[] = [];
  const first = world({ root: branching(live, ["a", {}]) });
  const lost = hostTool("t/a", () => Promise.reject(new QuasitError(codes.lease_lost, "private")));
  const { result, journal } = attempt({ ...first, tools: [lost, ...(first.tools ?? []).slice(1)] });
  await result;
  const again = world({ root: branching(replayed, ["a", {}]) });
  await expect(attempt(again, journal.records).result).resolves.toEqual({ branch: "none" });
  expect(live).toMatchObject([{ code: codes.lease_lost, message: "Lease lost: a", text: undefined }]);
  expect(replayed).toEqual(live);
  expect(journal.records.map(({ body }) => body).join()).not.toContain("private");
});

it("records a result that breaks the tool's contract as the call's failure", async () => {
  const live: Caught[] = [];
  const replayed: Caught[] = [];
  const first = world({ root: branching(live, ["a", {}]) });
  const wrong = { ...hostTool("t/a", () => Promise.resolve([] as never)) };
  const { result, journal } = attempt({ ...first, tools: [wrong, ...(first.tools ?? []).slice(1)] });
  await result;
  const again = world({ root: branching(replayed, ["a", {}]) });
  await expect(attempt(again, journal.records).result).resolves.toEqual({ branch: "none" });
  expect(live).toMatchObject([{ code: codes.invalid, message: "Invalid result from a" }]);
  expect(replayed).toEqual(live);
  expect(again.ran).toEqual([]);
});

const refusalRevisions = family.map(one =>
  limited(one, one.manifest.name === "child" ? { maxBytes: 20 } : { maxToolCalls: 2 }),
);

it("answers a refusal after the grant in its turn, and with the same failure when it repeats", async () => {
  const live: Caught[] = [];
  const replayed: Caught[] = [];
  const order: string[] = [];
  const large = { text: "longer than twenty bytes" };
  const root =
    (caught: Caught[]): Handler =>
    async ({ call }) => {
      const note = (alias: string) => (error: unknown) => {
        order.push(alias);
        caught.push(describeFailure(error));
      };
      // The second is too large for its task, and the third is one call too many.
      const calls: [string, JsonObject][] = [
        ["a", {}],
        ["child", large],
        ["b", {}],
      ];
      await Promise.all(calls.map(([alias, input]) => call(alias, input).then(() => order.push(alias), note(alias))));
      return {};
    };
  const first = { ...world({ root: root(live) }), revisions: refusalRevisions };
  const { result, journal, opened } = attempt(first);
  await result;
  expect(order).toEqual(["a", "child", "b"]);
  expect(first.ran).toEqual(["a"]);
  expect(opened).toEqual(["root"]);
  expect(live).toMatchObject([
    { code: codes.limit, message: "Task failed: child" },
    { code: codes.limit, message: "Tool call budget exhausted" },
  ]);
  const again = { ...world({ root: root(replayed) }), revisions: refusalRevisions };
  await attempt(again, journal.records).result;
  expect(replayed).toEqual(live);
  expect(order.slice(3)).toEqual(["a", "child", "b"]);
  expect(again.ran).toEqual([]);
});

it("records arguments that are not JSON as a failed call without its input", async () => {
  const live: Caught[] = [];
  const root = branching(live, ["a", { when: new Date(0) as never }]);
  const made = world({ root });
  const { result, journal } = attempt(made);
  await result;
  expect(live).toMatchObject([{ code: codes.invalid, message: "Expected JSON data" }]);
  expect(made.ran).toEqual([]);
  expect(JSON.parse(journal.issued[2] ?? "")).toMatchObject({ kind: "open", subject: { target: "t/a" } });
  expect(journal.issued[2]).not.toContain("input");
});

it("bounds a failure's message", async () => {
  const target = "t/" + "x".repeat(990) + "\u{1F600}".repeat(20);
  const live: Caught[] = [];
  const made = {
    ...world({ root: branching(live, ["a", {}]) }),
    revisions: [task("root", [{ alias: "a", target }])],
    tools: [hostTool(target, () => Promise.resolve({}))],
  };
  await attempt(made, [], { test: {} }).result;
  const message = live[0]?.message ?? "";
  expect(message).toHaveLength(1024);
  expect(message.startsWith("Refused in a test run: t/x")).toBe(true);
  // The cut went through a character of two units.
  expect(message.at(-1)).toBe("\uFFFD");
});

const large = { x: "too big" };
const notJson = { when: new Date(0) as never };

/** The code and the message of a failure alone. */
const brief = (failure: unknown) => {
  const { code, message } = failure as Partial<Caught>;
  return code ? { code, message } : "answered";
};

/** How the root's calls are recorded to have ended, in the order they were issued. */
function endings(records: readonly JournalRecord[]) {
  const steps = records.map(({ name, body }) => ({
    ...(JSON.parse(name) as { path: string; kind: string }),
    ...(JSON.parse(body) as { error?: string; message?: string }),
  }));
  return steps
    .filter(({ path, kind }) => path !== "0" && kind !== "open" && kind !== "enter")
    .toSorted((one, other) => one.path.localeCompare(other.path))
    .map(({ error, message }) => brief({ code: error, message }));
}

it("shows a task the same as the served engine does when a limit refuses its calls", async () => {
  const cases: { name: string; limits: Partial<TaskLimits>; calls: Record<string, JsonObject> }[] = [
    { name: "bytes", limits: { maxBytes: 8 }, calls: { a: large } },
    { name: "bytes, with a call waiting", limits: { maxBytes: 8 }, calls: { a: {}, b: large, c: {} } },
    { name: "calls", limits: { maxToolCalls: 1 }, calls: { a: {}, b: {} } },
    // The first counts as a call, though its arguments are not JSON.
    { name: "charged first", limits: { maxToolCalls: 1 }, calls: { a: notJson, b: {} } },
    { name: "depth", limits: { maxDepth: 0 }, calls: { a: {} } },
  ];
  for (const { name, limits, calls } of cases) {
    const observing =
      (seen: unknown[]): Handler =>
      async ({ call }) => {
        const ended = await Promise.allSettled(Object.entries(calls).map(([alias, input]) => call(alias, input)));
        seen.push(...ended.map(one => (one.status === "rejected" ? describeFailure(one.reason) : "answered")));
        return {};
      };
    const served: unknown[] = [];
    const evaluated: unknown[] = [];
    const { code: servedEnd = "ended" } = (await ending(serve({ ...world({ root: observing(served) }), limits }))) as {
      code?: string;
    };
    const { result, settled, journal } = attempt({ ...world({ root: observing(evaluated) }), limits });
    const { code: evaluatedEnd = "ended" } = (await ending(result)) as { code?: string };
    await settled;
    expect([name, evaluatedEnd, ...evaluated]).toEqual([name, servedEnd, ...served]);
    expect(served).toHaveLength(Object.keys(calls).length);
    // Each is recorded as the task saw it. One that was made after the stop has no record.
    const seen = served.filter(one => !(one as Partial<Caught>).message?.startsWith("Tool not granted"));
    expect([name, ...endings(journal.records)]).toEqual([name, ...seen.map(one => brief(one))]);
  }
});

it("rejects what a stopped task waits for with the stop, a refused call included, in the order of issue", async () => {
  const caught: unknown[] = [];
  const root: Handler = async ({ call }) => {
    const calls = Object.entries({ a: notJson, b: large, c: {} }).map(async ([alias, input]) => {
      await call(alias, input).catch((error: unknown) => caught.push([alias, brief(error)]));
    });
    await Promise.all(calls);
    return {};
  };
  const { result, settled, journal } = attempt({ ...world({ root }), limits: { maxBytes: 8 } });
  await expect(result).rejects.toMatchObject({ code: codes.limit });
  await settled;
  const stop = { code: codes.limit, message: "Exceeded maxBytes" };
  // The third is issued after the stop.
  expect(caught).toEqual([
    ["a", stop],
    ["b", stop],
    ["c", { code: codes.tool, message: "Tool not granted: c" }],
  ]);
  // What is recorded is why each was refused, not what ended its caller.
  expect(endings(journal.records)).toEqual([{ code: codes.invalid, message: "Expected JSON data" }, stop]);
});

function change(error: object) {
  Reflect.set(error, "code", codes.tool);
  Reflect.set(error, "message", "changed");
}

/** Unlike the support journal, this one hands out the very objects that it is given and keeps them in `bodies`. */
function keeping(bodies: Map<number, unknown>, saved: readonly JournalRecord[]) {
  const memory = memoryJournal(saved);
  const journal: typeof memory = {
    ...memory,
    async record(position, name, step, write) {
      let body = bodies.get(position);
      if (!body) {
        body = { ...(await write(issuedAt)), at: issuedAt };
        await memory.record(position, name, step, () => Promise.resolve(body as never));
        bodies.set(position, body);
      }
      return body as Awaited<ReturnType<typeof write>> & { at: number };
    },
  };
  return journal;
}

it("records nothing of what a task makes of an output it is handed", async () => {
  const bodies = new Map<number, unknown>();
  const root: Handler = async ({ call }) => {
    const output = await call("a", {});
    (output.list as number[]).push(2);
    return { ...Object.assign(output, { more: true }) };
  };
  const made = { ...world({ root }), tools: [hostTool("t/a", () => Promise.resolve({ list: [1] }))] };
  const revisions = [task("root", [{ alias: "a", target: "t/a" }])];
  const changed = { list: [1, 2], more: true };
  const first = attemptOn({ ...made, revisions }, keeping(bodies, []));
  await expect(first.result).resolves.toEqual(changed);
  await expect(attemptOn({ ...made, revisions }, keeping(bodies, first.journal.records)).result).resolves.toEqual(
    changed,
  );
  expect(bodies.get(3)).toEqual({ at: issuedAt, status: "succeeded", output: { list: [1] }, chargedBytes: 12 });
});

it("records nothing of what a task makes of the stop it is handed", async () => {
  const stopping = (caught: object[], tamper: (error: object) => void): Handler => {
    const note = (error: object) => {
      caught.push(error);
      tamper(error);
    };
    return async ({ call, signal }) => {
      const calls = Object.entries({ a: {}, child: {}, b: large });
      await Promise.all(calls.map(([alias, input]) => call(alias, input).catch(note)));
      note(signal.reason as object);
      return {};
    };
  };
  const limits = { maxBytes: 8 };
  const caught: object[] = [];
  const honest = attempt({ ...world({ root: stopping([], () => undefined) }), limits });
  const changing = attempt({ ...world({ root: stopping(caught, change) }), limits });
  await expect(honest.result).rejects.toMatchObject({ code: codes.limit });
  await expect(changing.result).rejects.toMatchObject({ code: codes.limit });
  expect(changing.journal.records).toEqual(honest.journal.records);
  // Each is an object of its own.
  expect(new Set(caught).size).toBe(4);
});

it("records nothing of what a task makes of a refusal it is handed", async () => {
  const root: Handler = ({ call }) => {
    void call("a", notJson).catch(change);
    return Promise.resolve({});
  };
  const { result, journal } = attempt(world({ root }));
  await result;
  expect(endings(journal.records)).toEqual([{ code: codes.invalid, message: "Expected JSON data" }]);
});

it("names and records a refused call by its refusal, without its input", async () => {
  const calls = ["x", "y", "z"].map((letter): [string, JsonObject] => ["child", { text: letter.repeat(500) }]);
  const { result, journal } = attempt({ ...world({ root: branching([], ...calls) }), revisions: refusalRevisions });
  await result;
  const subjects = journal.issued.map(name => JSON.parse(name) as { kind: string; subject: object });
  const child = { alias: "child", target: "child", revision: "r-child" };
  const size = { ...child, refusal: { error: codes.limit, message: "Exceeded maxBytes", chargedBytes: 511 } };
  const count = { ...child, refusal: { error: codes.limit, message: "Tool call budget exhausted", chargedBytes: 0 } };
  expect(subjects.filter(({ kind }) => kind === "open").map(({ subject }) => subject)).toEqual([
    { target: "root", revision: "r-root", input: {} },
    size,
    size,
    count,
  ]);
  expect(journal.records.map(({ name, body }) => name + body).join()).not.toMatch(/xx|yy|zz/);
});

it("records a dropped call that was refused by its refusal, and one that never began as cancelled", async () => {
  const root: Handler = ({ call }) => {
    const calls: [string, JsonObject][] = [
      ["a", notJson],
      ["child", { text: "longer than twenty bytes" }],
      ["b", {}],
    ];
    for (const [alias, input] of calls) {
      void call(alias, input);
    }
    return Promise.resolve({});
  };
  const revisions = family.map(one => (one.manifest.name === "child" ? limited(one, { maxBytes: 20 }) : one));
  const made = { ...world({ root }), revisions };
  const { result, journal } = attempt(made);
  await result;
  expect(endings(journal.records)).toEqual([
    { code: codes.invalid, message: "Expected JSON data" },
    { code: codes.limit, message: "Task failed: child" },
    { code: codes.cancelled, message: "Invocation cancelled" },
  ]);
  await expect(attempt(made, journal.records).result).resolves.toEqual({});
  expect(made.ran).toEqual([]);
});

it("gives a task an object of its own at each place of an output, in both evaluations", async () => {
  const shared = { list: [1] };
  const large = { zero: -0, one: shared, other: { deep: [shared, shared.list] } };
  const seen: unknown[] = [];
  const root: Handler = async ({ call }) => {
    const output = (await call("a", {})) as { zero: number; one: { list: number[] } };
    output.one.list.push(2);
    seen.push(output);
    return { changed: output };
  };
  const made = {
    revisions: [task("root", [{ alias: "a", target: "t/a" }])],
    handlers: { root },
    tools: [hostTool("t/a", () => Promise.resolve(large))],
  };
  // It hands out what `write` made, and the same again from what it saved.
  const bodies = new Map<number, unknown>();
  const first = attemptOn(made, keeping(bodies, []));
  await first.result;
  const saved = first.journal.records.slice(0, 4);
  await expect(attemptOn(made, keeping(bodies, saved)).result).resolves.toBeDefined();
  // And from text, as another process has it.
  await expect(attempt(made, first.journal.records).result).resolves.toBeDefined();
  const changed = { one: { list: [1, 2] }, other: { deep: [{ list: [1] }, [1]] } };
  expect(seen).toEqual([
    { zero: -0, ...changed },
    { zero: -0, ...changed },
    { zero: -0, ...changed },
  ]);
});

it("gives a task a member named `__proto__` of an output as any other", async () => {
  const output = JSON.parse('{"__proto__":{"n":1}}') as JsonObject;
  let seen: string[] = [];
  const root: Handler = async ({ call }) => {
    seen = Object.keys(await call("a", {}));
    return {};
  };
  await attempt({
    ...world({ root }),
    tools: [hostTool("t/a", () => Promise.resolve(output))],
    revisions: [task("root", [{ alias: "a", target: "t/a" }])],
  }).result;
  expect(seen).toEqual(["__proto__"]);
});
