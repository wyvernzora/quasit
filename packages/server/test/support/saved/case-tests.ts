import { onTestFinished } from "vitest";

import type { Json, JsonObject } from "@quasit/core";

import { selectorsOpener } from "../../../dist/durable/frames/saved-run/argument.js";
import { sealedInputReader } from "../../../dist/durable/history/input.js";
import { runTraceReader, type TraceLimits, traceLimits } from "../../../dist/durable/history/inspect/read.js";
import { openSealedReads } from "../../../dist/durable/history/read-pool.js";
import { testedCase } from "../../../dist/saved/tested/prove.js";
import { admissionOf } from "../../../dist/store/saved/admitted/runs.js";
import type { TestMay } from "../../../src/saved/admit/asked.js";
import { encodeJson } from "../../../src/durable/encode-json.js";
import { builtRing } from "../durable/built-ring.js";
import type { decisions } from "../durable/decisions.js";
import { model } from "../durable/model-server.js";
import { completed, createTask } from "../durable/saves.js";

import { taskIdOf } from "./by-name.js";
import { inferenceTask, queued, runningWorkspace, type RunningWorkspace } from "./run-host.js";
import { id } from "./saving.js";
import { storeId } from "./starting.js";
import { provenTest } from "./test-starts.js";

/** One that is left is not waited for. */
type Call = readonly [alias: string, input: JsonObject, left?: "left"];
type Fixture = readonly [select: string, input: JsonObject | null, output: JsonObject];

/** A case of a task that makes these calls in turn and answers with what each gave, or `failed`. */
export interface CalledCase {
  /** The task of the case, which makes the calls unless it is another. */
  readonly of?: "calling" | "answering";
  readonly calls?: readonly Call[];
  /** Whether the task fails once it has made them. */
  readonly fails?: boolean;
  /** Those without an input are for every other one. */
  readonly fixtures?: readonly Fixture[];
  readonly expected?: readonly Json[];
}

const calling = `export default async (input: any, { tools }: any) => {
  const got = [];
  for (const [alias, sent, left] of input.calls) {
    const reply = tools[alias](sent).catch(() => "failed");
    got.push(left ?? (await reply));
  }
  if (input.fails) {
    throw new Error("It was asked to");
  }
  return { got };
};
`;
const callingTask = createTask("calling", calling, [
  { alias: "copy", select: "copy" },
  { alias: "send", select: "mail/send" },
  { alias: "kept", select: "kv/get", with: { namespace: "notes" } },
  { alias: "clerk", select: "clerk" },
  { alias: "choosy", select: "throwing" },
]);

const textOf = (value: object) => encodeJson(value as Json, 1_000_000);

type NamedCase = readonly [name: string, given: CalledCase];

const createCase = ([name, { of = "calling", calls = [], fails = false, fixtures = [], expected }]: NamedCase) => ({
  ...{ op: "createCase", taskName: of, name, inputText: textOf({ calls, fails }) },
  ...(expected && { expectedOutputText: textOf({ got: expected }) }),
  fixtures: fixtures.map(([select, input, output]) => ({
    ...(input ? { kind: "recorded", inputText: textOf(input) } : { kind: "mock" }),
    ...{ select, outputText: textOf(output) },
  })),
});

/** What reads the tests of cases that were admitted to this installation. */
export async function testSourcesOf({ pool, url }: RunningWorkspace, limits: Partial<TraceLimits> = {}) {
  const reads = await openSealedReads({ url });
  onTestFinished(() => reads.close());
  return {
    db: pool,
    sealedInput: sealedInputReader(reads, { maxConcurrent: 2, timeoutMs: 20_000 }),
    open: selectorsOpener(builtRing),
    readTrace: runTraceReader({ sessions: reads, keys: builtRing }, { ...traceLimits, ...limits }),
  };
}

/** An installation whose draft has a task with these cases, of which a test can be admitted. */
export async function caseWorkspace(
  url: string,
  opening: ReturnType<typeof decisions>,
  given: Readonly<Record<string, CalledCase>>,
) {
  const workspace = await runningWorkspace(url, opening);
  const edits = [callingTask, inferenceTask("answering", model), ...Object.entries(given).map(createCase)];
  const { result } = completed(await workspace.save({ edits }));
  const { draftId } = result;
  const rootOf = (name: string) => {
    const { of = "calling" } = given[name] ?? {};
    return id(result.tasks.find(({ taskId }) => taskId === taskIdOf(of))?.taskId ?? "");
  };
  const cases = new Map(result.cases.map(({ name, caseId, versionId }) => [name, { caseId, versionId }]));
  const caseOf = (name: string) => cases.get(name) ?? { caseId: "", versionId: "" };
  /** What the tools of the task are, for a test that may really call them. */
  const targets = {
    send: { kind: "connection", id: id(workspace.mailId), tool: "send" },
    kept: { kind: "builtin", id: storeId },
  } as const;
  const start = async (name: string, may: Partial<TestMay> = {}, snapshotId = draftId) => {
    const asked = {
      root: rootOf(name),
      may: { live: [], modelGrants: [], ...may },
      given: { caseId: caseOf(name).caseId },
    };
    const own = { ...workspace, draftId: snapshotId };
    const test = await provenTest({ ...own, proven: scope => workspace.proven(scope, snapshotId) }, asked);
    return queued(workspace, test);
  };
  const verdictOf = async (runId: string, limits?: Partial<TraceLimits>) => {
    const admission = await admissionOf(workspace.pool, runId);
    return admission && (await testedCase(await testSourcesOf(workspace, limits), admission)).verdict;
  };
  return { ...workspace, draftId, caseOf, targets, start, verdictOf };
}
