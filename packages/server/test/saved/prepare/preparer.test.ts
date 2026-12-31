import { type ChildProcess, spawn } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { setImmediate as nextTurn } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { expect, it, onTestFinished, vi } from "vitest";

import { decodeProduct, maxProductBytes, preparationAbis } from "../../../dist/saved/prepare/product.js";
import { type PreparerOptions, TaskPreparer } from "../../../dist/saved/prepare/worker/preparer.js";
import type { AuthoredField } from "../../../src/saved/commands/bounds.js";
import { encodeCase } from "../../../src/saved/save/authored.js";
import { plainContract } from "../../support/saved/contract.js";
import { id, observe, plainCase, prepared } from "../../support/saved/saving.js";
import { stored, type StoredFields } from "../../support/saved/stored-task.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const scripted = new URL("../../support/saved/preparing-process.ts", import.meta.url);
const host = fileURLToPath(new URL("../../support/saved/preparing-host.ts", import.meta.url));

function preparer(options?: PreparerOptions) {
  const made = new TaskPreparer(options);
  onTestFinished(() => made.close());
  return made;
}

const refused = (field: AuthoredField, problem: object) => ({
  state: "refused",
  diagnostic: { subject: { kind: "task", taskId: "a", field }, ...problem },
});

/** The processes that this one starts, with their starts and ends in order. */
function startedProcesses() {
  const log: string[] = [];
  const children: ChildProcess[] = [];
  const listen = (message: unknown) => {
    const { process: child } = message as { process: ChildProcess };
    const name = String(children.push(child));
    log.push("start " + name);
    child.on("exit", () => log.push("end " + name));
  };
  subscribe("child_process", listen);
  onTestFinished(() => void unsubscribe("child_process", listen));
  const last = () => {
    const child = children.at(-1);
    if (!child) {
      throw new Error("No process was started");
    }
    return child;
  };
  return { log, last };
}

/** What is answered by the time that the process has ended. */
const answeredAtEnd = <Outcome>(outcome: Promise<Outcome>, child: ChildProcess) =>
  Promise.race([outcome, once(child, "exit").then(() => nextTurn("no answer"))]);

it.each<[string, Omit<StoredFields, "name" | "tools">, ReturnType<typeof refused>]>([
  [
    "broken TypeScript",
    { source: "export default () => {" },
    refused("source", { code: "TS1005", message: "'}' expected.", line: 1, column: 23 }),
  ],
  [
    "a module that emits no valid ESM",
    { source: "const own = 1; const own = 2; export default () => 1;" },
    refused("source", { code: "invalid_module", message: "Identifier '…' has already been declared" }),
  ],
  [
    "a model of another syntax",
    { driver: "inference", options: '{"model":"secret"}' },
    refused("options", {
      code: "model_malformed",
      message: "Expected provider/model at /model",
      pointer: "/model",
    }),
  ],
  [
    "an unknown reasoning effort",
    { driver: "inference", options: '{"model":"a/b","reasoningEffort":"secret"}' },
    refused("options", {
      code: "reasoning_effort_unknown",
      message: "Expected one of off, minimal, low, medium, high, xhigh, max at /reasoningEffort",
      pointer: "/reasoningEffort",
    }),
  ],
  [
    "an option of the other driver",
    { options: '{"model":"a/b"}' },
    refused("options", { code: "unknown_option", message: "The driver has no such option" }),
  ],
  [
    "a schema that no task can have",
    { outputSchemaText: '{"type":"object","$ref":"secret"}' },
    refused("outputSchemaText", {
      code: "schema_unsupported",
      message: "This schema has a keyword, a value or a nesting that a task cannot have",
    }),
  ],
  [
    "a limit below zero",
    { driver: "inference", limitsText: '{"maxTokens":-1}' },
    refused("limitsText", {
      code: "invalid_limit",
      message: "Expected a whole number from 0",
      pointer: "/maxTokens",
    }),
  ],
  [
    "options that are no object",
    { options: "[]" },
    refused("options", { code: "not_object", message: "This JSON is not an object" }),
  ],
])("%s is saved, and then refused for the field that has it", async (_, fields, outcome) => {
  const { driver = "typescript", source = "Read", options = "{}", ...contract } = fields;
  const edits = [{ op: "createTask" as const, name: "one", driver, source, options, ...plainContract, ...contract }];
  const { newTasks } = await prepared({ edits }, observe({}));
  const [saved] = newTasks;
  if (!saved) {
    throw new Error("Nothing was saved");
  }
  const { member, authored } = saved;
  const request = { ...stored({ driver }), versionId: member.version, authoredDigest: member.digest, authored };

  const tasks = preparer();
  expect(await tasks.prepare(request)).toEqual(outcome);
  expect(await tasks.prepare(request)).toEqual(outcome);
});

it("a second process makes the same bytes, and the caller keeps its own", async () => {
  const requests = [
    stored({ source: "export default (input: object) => ({ zero: -0, input });\r\n" }),
    stored({ driver: "inference", source: "Größe 🦊\r\n", options: '{ "reasoningEffort": "low", "model": "a/b" }' }),
  ];
  const first = preparer();
  const second = preparer();
  for (const request of requests) {
    const bytes = Buffer.from(request.authored);
    const outcome = await first.prepare(request);
    expect(await second.prepare(request)).toEqual(outcome);
    expect(Buffer.compare(request.authored, bytes)).toBe(0);
    if (outcome.state !== "prepared") {
      throw new Error("Not prepared: " + JSON.stringify(outcome));
    }
    expect(outcome.bytes.byteLength).toBe(outcome.bytes.buffer.byteLength);
    const { abi, driver } = request;
    expect(decodeProduct(outcome.bytes, { abi, driver, digest: outcome.digest }).artifact.payload).toEqual(
      driver === "typescript"
        ? { source: "export default (input) => ({ zero: -0, input });\n" }
        : { instructions: "Größe 🦊\r\n", model: "a/b", reasoningEffort: "low" },
    );
  }
});

it("a stored version that is not what its set says is damaged, and no mistake of its author", async () => {
  const request = stored({ source: "broken (" });
  const other = stored({ source: "export default () => 2;" });
  const ofCase = encodeCase({ ...plainCase, name: "one", taskId: id("a"), inputText: "broken (" });
  const cut = request.authored.slice(0, -1);
  const tasks = preparer();
  for (const change of [
    { name: "two" },
    { driver: "inference", abi: preparationAbis.inference },
    { authoredDigest: other.authoredDigest },
    { authored: other.authored },
    { authored: ofCase },
    { authored: cut },
  ] as const) {
    expect(await tasks.prepare({ ...request, ...change })).toEqual({ state: "damaged" });
  }
});

it("a text or a record is held to its limit in bytes, and an ABI to the present one", async () => {
  const source = "export default () => '🦊';";
  const textBytes = Buffer.byteLength(source);
  const fits = stored({ source });
  const longer = stored({ source: source + " " });
  const options = stored({ options: "{}".padEnd(textBytes + 1) });
  const tooLong = { code: "text_too_large", message: "This is longer than a task may have" };
  const tasks = preparer({ limits: { textBytes, recordBytes: options.authored.length } });
  expect(await tasks.prepare(fits)).toMatchObject({ state: "prepared" });
  expect(await tasks.prepare(longer)).toEqual(refused("source", tooLong));
  expect(await tasks.prepare(options)).toEqual(refused("options", tooLong));

  const padded = stored({ source: "x".repeat(options.authored.length) });
  expect(await tasks.prepare(padded)).toEqual({ state: "unavailable", reason: "record_too_large" });
  expect(await tasks.prepare({ ...fits, abi: "typescript-0" })).toEqual({
    state: "unavailable",
    reason: "unsupported_abi",
  });
  expect(() => new TaskPreparer({ limits: { memoryMb: 257 } })).toThrow("Expected 1 to 256 as memoryMb");
});

it("a source that exhausts the compiler's stack is unavailable, and its neighbour is prepared", async () => {
  const { log } = startedProcesses();
  const tasks = preparer({ limits: { productBytes: 2000 } });
  const nested = stored({ source: `export default () => ${"(".repeat(20_000)}1${")".repeat(20_000)};` });
  expect(await tasks.prepare(nested)).toEqual({ state: "unavailable", reason: "failed" });
  expect(log).toEqual(["start 1", "end 1"]);
  expect(await tasks.prepare(stored({}))).toMatchObject({ state: "prepared" });

  const large = stored({ source: `export default () => "${"a".repeat(2000)}";` });
  expect(await tasks.prepare(large)).toEqual(
    refused("source", { code: "product_too_large", message: "This comes to more than a task may have" }),
  );
  expect(log).toEqual(["start 1", "end 1", "start 2"]);
});

it("a source or a record that uses up the heap ends its own process alone", async () => {
  const { log } = startedProcesses();
  const tasks = preparer({ limits: { memoryMb: 128 } });
  // Every line of the compiled text is indented, which makes some hundred times as much of it.
  const indented = `export default () => {${"{".repeat(300)}${"a;".repeat(75_000)}${"}".repeat(300)}}`;
  expect(await tasks.prepare(stored({ source: indented }))).toEqual({ state: "unavailable", reason: "out_of_memory" });
  expect(log).toEqual(["start 1", "end 1"]);
  expect(await tasks.prepare(stored({}))).toMatchObject({ state: "prepared" });

  const link = { spelling: "two", target: { kind: "task", id: id("b") } } as const;
  const pinned = { alias: "two", link, with: { empty: Array.from({ length: 3_500_000 }, () => []) } };
  expect(await tasks.prepare(stored({ tools: [pinned] }))).toEqual({ state: "unavailable", reason: "out_of_memory" });
  expect(log).toEqual(["start 1", "end 1", "start 2", "end 2"]);
  expect(await tasks.prepare(stored({}))).toMatchObject({ state: "prepared" });
});

it.each([
  ["throw Expected provider/model at /model", "failed"],
  ["throw task.ts:1:1: '}' expected.", "failed"],
  ["exit", "exited"],
  ["garble", "malformed_answer"],
  [`forge 0 ${"a".repeat(64)}`, "malformed_answer"],
  [`forge ${String(maxProductBytes + 1)} ${"a".repeat(64)}`, "malformed_answer"],
  ["forge 1 bad", "malformed_answer"],
  [`forge 1 ${"A".repeat(64)}`, "malformed_answer"],
  ["exhaust", "out_of_memory"],
])("a process that fails has ended before the next one starts: %s", async (source, reason) => {
  const { log, last } = startedProcesses();
  const tasks = preparer({ entry: scripted, limits: { memoryMb: 32 } });
  // The state alone, since a difference in millions of bytes cannot be shown.
  const outcome = tasks.prepare(stored({ source })).then(answer => ("reason" in answer ? answer.reason : answer.state));
  expect(await answeredAtEnd(outcome, last())).toBe(reason);
  expect(log).toEqual(["start 1", "end 1"]);
  expect(await tasks.prepare(stored({ source: "fine" }))).toMatchObject({ state: "prepared" });
  expect(await tasks.prepare(stored({ source: "fine" }))).toMatchObject({ state: "prepared" });
  expect(log).toEqual(["start 1", "end 1", "start 2"]);
});

it("a source that never ends is stopped when its time is over, and a second request is refused meanwhile", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  const { log, last } = startedProcesses();
  const tasks = preparer({ entry: scripted, limits: { timeoutMs: 1000 } });
  const begun = once(process, "SIGUSR2");
  const outcome = tasks.prepare(stored({ source: "loop" }));
  await begun;
  vi.advanceTimersByTime(999);
  expect(await tasks.prepare(stored({ source: "fine" }))).toEqual({ state: "busy" });
  expect(last().killed).toBe(false);
  vi.advanceTimersByTime(1);
  await nextTurn();
  expect(last().killed).toBe(true);
  expect(await outcome).toEqual({ state: "unavailable", reason: "timeout" });
  expect(log).toEqual(["start 1", "end 1"]);
  expect(await tasks.prepare(stored({ source: "fine" }))).toMatchObject({ state: "prepared" });
});

it("closing stops what runs, and resolves once the process has ended", async () => {
  const { log } = startedProcesses();
  const tasks = preparer({ entry: scripted });
  const begun = once(process, "SIGUSR2");
  const outcome = tasks.prepare(stored({ source: "loop" }));
  await begun;
  await tasks.close();
  expect(log).toEqual(["start 1", "end 1"]);
  expect(await outcome).toEqual({ state: "unavailable", reason: "closed" });
  expect(await tasks.prepare(stored({ source: "fine" }))).toEqual({ state: "unavailable", reason: "closed" });

  const other = preparer({ entry: scripted });
  const stopped = other.prepare(stored({ source: "fine" }));
  await other.close();
  expect(await stopped).toEqual({ state: "unavailable", reason: "closed" });
});

it("a process that ends between two requests is replaced", async () => {
  const { log, last } = startedProcesses();
  const tasks = preparer({ entry: scripted });
  expect(await tasks.prepare(stored({ source: "fine" }))).toMatchObject({ state: "prepared" });
  const ended = once(last(), "exit");
  last().kill("SIGKILL");
  await ended;
  expect(await tasks.prepare(stored({ source: "fine" }))).toMatchObject({ state: "prepared" });
  expect(log).toEqual(["start 1", "end 1", "start 2"]);
});

function startHost(...sources: string[]) {
  // In a group of its own, which is all that a signal gone astray can reach.
  const server = spawn(process.execPath, [host, ...sources], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
  onTestFinished(() => void server.kill("SIGKILL"));
  return server;
}

const answersIn = (output: string) => output.split("\n").filter(line => line !== "" && !line.startsWith("process "));

it.each(["/missing/node", ""])("a process that does not start is unavailable, and harms no other: '%s'", async path => {
  const server = startHost("start " + path, "fine");
  const exit = once(server, "exit");
  expect(answersIn(await text(server.stdout))).toEqual(["failed", "prepared"]);
  expect(await exit).toEqual([0, null]);
});

it("a process gets nothing of the server's environment", async () => {
  vi.stubEnv("QUASIT_TEST_SECRET", "secret");
  onTestFinished(() => void vi.unstubAllEnvs());
  const outcome = await preparer({ entry: scripted }).prepare(stored({ source: "environment" }));
  const made = outcome.state === "prepared" ? Buffer.from(outcome.bytes).toString() : outcome.state;
  expect(made).toContain("names: ");
  expect(made).not.toContain("QUASIT_TEST_SECRET");
});

it("nothing that a process prints reaches the server's output, the report of its abort included", async () => {
  const server = startHost("print secret", "exhaust");
  const [output, errors] = await Promise.all([text(server.stdout), text(server.stderr)]);
  expect(answersIn(output)).toEqual(["prepared", "out_of_memory"]);
  expect(errors).toBe("");
});

const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

it("a server that is killed leaves no process behind, not even one that is busy", async () => {
  const server = startHost("loop");
  const lines = createInterface(server.stdout)[Symbol.asyncIterator]();
  const { value: started } = (await lines.next()) as { value: string };
  const pid = Number(started.replace("process ", ""));
  onTestFinished(() => {
    if (isRunning(pid)) {
      process.kill(pid, "SIGKILL");
    }
  });
  expect((await lines.next()).value).toBe("begun");
  expect(isRunning(pid)).toBe(true);
  server.kill("SIGKILL");
  await vi.waitFor(
    () => {
      expect(isRunning(pid)).toBe(false);
    },
    { timeout: 10_000, interval: 50 },
  );
});
