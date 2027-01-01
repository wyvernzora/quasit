import { AsyncResource } from "node:async_hooks";
import { setImmediate, setTimeout } from "node:timers/promises";

import {
  type HostTool,
  inMemoryCatalog,
  type Invocation,
  type JsonObject,
  type TaskDriver,
  type TaskRevision,
  ToolError,
} from "@quasit/core";

import type { EnvelopeBody } from "../../../dist/durable/frames/kinds.js";

import { isHeld, record, released } from "./recorded.ts";

const object = { type: "object" };

const argument = "as before";

/** What happened in this process to the runs it evaluated, in order. */
export const events: string[] = [];

/** A context outside any run. */
const elsewhere = new AsyncResource("elsewhere");

export type Handler = (invocation: Invocation, input: JsonObject) => Promise<JsonObject>;

const handlersOf = (database: string, id: string): Record<string, Handler> => ({
  /** Goes on whatever its calls end with. It makes none while `<run> before <alias>` is held. */
  async root({ call, drained }, { text }) {
    const answers = [];
    for (const [alias, input] of Object.entries({ first: { text, argument }, nested: { text }, second: { text } })) {
      await released(`${id} before ${alias}`, database);
      const reply = call(alias, input as JsonObject);
      drained?.();
      answers.push(await reply.catch(() => ({ caught: true })));
    }
    return { text, answers } as JsonObject;
  },
  nested: ({ call }, input) => call("inner", input),
  /** Issues all its calls at once. */
  async parallel({ call }, { text }) {
    const inputs: [string, JsonObject][] = [
      ["first", { text } as JsonObject],
      ["second", { text } as JsonObject],
      ["inner", { text, argument } as JsonObject],
    ];
    return { text, answers: await Promise.all(inputs.map(([alias, input]) => call(alias, input))) } as JsonObject;
  },
  failing: ({ call }, input) => call("fail", input),
  detached: ({ call }, input) => elsewhere.runInAsyncScope(() => call("inner", input)),
  /** Makes its call only once its run is not held. */
  async waiting({ call, drained }, input) {
    await released(id, database);
    const reply = call("inner", input);
    // The report after the first turn came before there was a call to wait for.
    drained?.();
    return reply;
  },
  /** Makes its second call once its run is not held, with the first still under way. */
  async impatient({ call }, input) {
    const first = call("deaf", input);
    await released(id, database);
    await call("inner", input);
    return first;
  },
});

function task(name: string, targets: string[]): TaskRevision {
  const tools = targets.map(target => ({ alias: target, target }));
  const manifest = { name, description: name, driver: "fake", input: object, output: object, tools };
  return { revision: "r-" + name, manifest, artifact: { version: 1, payload: {} } };
}

const tasks = [
  task("root", ["first", "nested", "second"]),
  task("nested", ["inner"]),
  task("parallel", ["first", "second", "inner"]),
  task("failing", ["fail"]),
  task("waiting", ["inner"]),
  task("impatient", ["deaf", "inner"]),
  task("detached", ["inner"]),
  // Its records have room for its revision only under a larger limit than a run may be given.
  { ...task("oversized", []), revision: "r".repeat(85_000) },
];

/** Report as a sandbox does: once all that the task does after its first turn, or after a reply, is done. */
function reporting(invocation: Invocation): Invocation {
  const report = () => void setImmediate().then(() => invocation.drained?.());
  report();
  return {
    ...invocation,
    call: (alias, input) => {
      const reply = invocation.call(alias, input);
      void reply.then(report, report);
      return reply;
    },
  };
}

/** `disposing` is what each disposal waits for. */
export const driverOf = (handlers: Record<string, Handler>, disposing?: () => Promise<unknown>): TaskDriver => ({
  versions: [1],
  open: (_artifact, { name }, invocation) =>
    Promise.resolve({
      run: (input: JsonObject) => {
        const handle = handlers[name] ?? (() => Promise.resolve({}));
        return handle(reporting(invocation), input);
      },
      dispose: async () => {
        await setImmediate();
        await disposing?.();
        events.push("disposed " + name);
      },
    }),
  close: () => Promise.resolve(),
});

/** Tools that note each execution in the database. The second does not end while its run is held, unless it is stopped. */
function toolsOf(database: string, id: string): HostTool[] {
  const tool = (name: string, answer: (input: JsonObject, signal: AbortSignal) => Promise<JsonObject>): HostTool => ({
    contract: { name, description: name, input: object, output: object },
    async execute(input, signal) {
      await record(database, id, name);
      return answer(input, signal);
    },
  });
  const echo = (name: string) => tool(name, input => Promise.resolve({ from: name, input }));
  const second = tool("second", async (input, signal) => {
    while (await isHeld(database, id)) {
      if (signal.aborted) {
        await record(database, id, "second stopped");
        throw new Error("The second tool was stopped");
      }
      await setTimeout(20);
    }
    return { from: "second", input };
  });
  const fail = tool("fail", ({ text }) => Promise.reject(new ToolError(text as string)));
  /** Does not end while `<run> deaf` is held, whatever its signal says. */
  const deaf = tool("deaf", async input => {
    await released(`${id} deaf`, database);
    return { from: "deaf", input };
  });
  return [echo("first"), echo("inner"), second, deaf, fail];
}

/** What a run of `task` is evaluated with. It has no sources. */
export function prepared(database: string, id: string, envelope: Pick<EnvelopeBody, "task" | "input" | "limits">) {
  const drivers = { fake: driverOf(handlersOf(database, id)) };
  const host = { drivers, policy: () => true, tools: toolsOf(database, id) };
  const loaded = { tasks: inMemoryCatalog(tasks), discover: () => Promise.resolve([]), hostOf: () => host };
  const revision = tasks.find(({ manifest }) => manifest.name === envelope.task)?.revision;
  return { envelope: () => Promise.resolve(envelope), revision, load: () => Promise.resolve(loaded) };
}
