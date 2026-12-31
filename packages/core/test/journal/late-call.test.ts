import { expect, it, vi } from "vitest";

import { codes, type EdgeDecorator, type QuasitError } from "@quasit/core";

import { attempt, attemptOn, ending, hostTool } from "../support/journal.js";
import { limited } from "../support/journal-world.js";
import { type RunTime, runTime, slowJournal } from "../support/run-time.js";
import { type Handler, task } from "../support/test-run.js";

const own = { alias: "send", target: "t/send" };
const tools = [hostTool("t/send", () => Promise.resolve({}))];

/** `root` calls both of the others, and each of them sends something. Only `short` has a limit of its own. */
const revisions = [
  task("root", [
    { alias: "short", target: "short" },
    { alias: "long", target: "long" },
  ]),
  limited(task("short", [own]), { timeoutMs: 100 }),
  task("long", [own]),
];
const sending: Handler = ({ call }) => call("send", {});
/** Calls each in turn, at a moment that is no whole number of milliseconds after its own time began. */
const later =
  (time: RunTime): Handler =>
  async ({ call }) => {
    time.block(0.3);
    const told = (alias: string) =>
      call(alias, {}).then(
        () => "sent",
        (error: unknown) => (error as QuasitError).code,
      );
    return { ends: [await told("short"), await told("long")] };
  };

/** A run whose process is busy for so long, and calls no timer, right before this task sends anything. */
function busyBeforeSending(name: string, ms: number) {
  const time = runTime(600);
  const sent: string[] = [];
  const decorateEdge: EdgeDecorator = (caller, _binding, tool) => ({
    ...tool,
    execute: (_input, _signal, refuseStopped) => {
      if (caller.manifest.name === name) {
        time.block(ms);
      }
      refuseStopped();
      sent.push(caller.manifest.name);
      return Promise.resolve({});
    },
  });
  const world = { revisions, handlers: { root: later(time), short: sending, long: sending }, tools, decorateEdge };
  const { result } = attemptOn(world, slowJournal(time, {}), { clock: time.clock });
  return { sent, result };
}

it.each([
  ["before its end", 99.5, ["short", "long"], ["sent", "sent"]],
  ["just past its end", 100.2, ["long"], [codes.timeout, "sent"]],
])("a task that is busy until %s sends only what it may, and the other goes on", async (_, ms, sent, ends) => {
  const run = busyBeforeSending("short", ms);
  await expect(run.result).resolves.toEqual({ ends });
  expect(run.sent).toEqual(sent);
});

it.each([
  ["both", "short", 600, []],
  // Which is over at 600 ms exactly, 0.1 ms ago, though it rounds up to 600 ms left as the call is made.
  ["the last", "long", 599.8, ["short"]],
])("of two tasks %s cannot send once the time of the one above them is over", async (_, name, ms, sent) => {
  const run = busyBeforeSending(name, ms);
  expect(await ending(run.result)).toMatchObject({ code: codes.timeout });
  expect(run.sent).toEqual(sent);
});

it("each call is told its place in the run and when it was issued, however late it is made", async () => {
  const time = runTime(600);
  const told: unknown[] = [];
  const decorateEdge: EdgeDecorator = (_caller, _binding, tool) => ({
    ...tool,
    execute: (_input, _signal, _refuseStopped, issued) => {
      told.push(issued);
      time.block(20);
      return Promise.resolve({});
    },
  });
  // Both are issued before either is made.
  const root: Handler = async ({ call }) => {
    await Promise.all([call("send", {}), call("send", {})]);
    return {};
  };
  const world = { revisions: [task("root", [own])], handlers: { root }, tools, decorateEdge };
  const journal = slowJournal(time, {});
  const startedAt = time.clock.now();
  await attemptOn(world, journal, { clock: time.clock }).result;
  expect(time.clock.now()).toBeGreaterThanOrEqual(startedAt + 40);
  const opens = journal.records
    .map(({ name, body }) => ({ ...(JSON.parse(name) as Issued), ...(JSON.parse(body) as { at: number }) }))
    .filter(({ kind, path }) => kind === "open" && path !== "0");
  expect(told).toEqual(opens.map(({ path, at }) => ({ path, at })));
  expect(opens).toMatchObject([
    { path: "0/0", at: startedAt },
    { path: "0/1", at: startedAt },
  ]);
});

interface Issued {
  readonly kind: string;
  readonly path: string;
}

it("a tool that nothing stands before gets its input and its signal alone", async () => {
  const execute = vi.fn(() => Promise.resolve({}));
  const world = {
    revisions: [task("root", [own])],
    handlers: { root: sending },
    tools: [hostTool("t/send", execute)],
  };
  await attempt(world).result;
  expect(execute.mock.calls).toEqual([[{}, expect.any(AbortSignal)]]);
});
