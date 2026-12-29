import { setImmediate, setTimeout } from "node:timers/promises";

import {
  type EvaluatedRun,
  type HostTool,
  inMemoryCatalog,
  type Invocation,
  type JsonObject,
  type TaskDriver,
  type TaskRevision,
  ToolError,
} from "@quasit/core";

import { isHeld, record } from "./recorded.ts";

const object = { type: "object" };

/** What the first tool is called with, which a later process can be told to change. */
const argument = process.env.QUASIT_TEST_ARGUMENT ?? "as before";

/** What happened in this process to the runs it evaluated, in order. */
export const events: string[] = [];

type Handler = (invocation: Invocation, input: JsonObject) => Promise<JsonObject>;

const handlers: Record<string, Handler> = {
  /** Goes on whatever its calls end with. */
  async root({ call }, { text }) {
    const answers = [];
    for (const [alias, input] of Object.entries({ first: { text, argument }, nested: { text }, second: { text } })) {
      answers.push(await call(alias, input as JsonObject).catch(() => ({ caught: true })));
    }
    return { text, answers } as JsonObject;
  },
  nested: ({ call }, input) => call("inner", input),
  failing: ({ call }, input) => call("fail", input),
};

function task(name: string, targets: string[]): TaskRevision {
  const tools = targets.map(target => ({ alias: target, target }));
  const manifest = { name, description: name, driver: "fake", input: object, output: object, tools };
  return { revision: "r-" + name, manifest, artifact: { version: 1, payload: {} } };
}

const tasks = [task("root", ["first", "nested", "second"]), task("nested", ["inner"]), task("failing", ["fail"])];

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

const driver: TaskDriver = {
  versions: [1],
  open: (_artifact, { name }, invocation) =>
    Promise.resolve({
      run: (input: JsonObject) => {
        const handle = handlers[name] ?? (() => Promise.resolve({}));
        return handle(reporting(invocation), input);
      },
      dispose: async () => {
        await setImmediate();
        events.push("disposed " + name);
      },
    }),
  close: () => Promise.resolve(),
};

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
  return [echo("first"), echo("inner"), second, fail];
}

/** What a run of `task` is evaluated with. */
export function prepared(database: string, id: string, run: EvaluatedRun, maxBytes = 1_000_000) {
  const host = { tasks: inMemoryCatalog(tasks), drivers: { fake: driver }, policy: () => true, limits: { maxBytes } };
  return { host: { ...host, tools: toolsOf(database, id) }, run };
}
