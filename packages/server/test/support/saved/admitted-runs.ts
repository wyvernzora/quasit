import { randomUUID } from "node:crypto";

import { expect, onTestFinished, vi } from "vitest";

import { digestOf } from "../../../dist/durable/admission/catalog.js";
import type { RunSelectors, SelectedTask } from "../../../dist/durable/admission/selectors.js";
import { inTransaction } from "../../../dist/durable/admission/transaction.js";
import { sealedInputReader } from "../../../dist/durable/history/input.js";
import { openSealedReads } from "../../../dist/durable/history/read-pool.js";
import type { CheckEvidence } from "../../../dist/saved/check/run/evidence.js";
import { evidenceCodec } from "../../../dist/saved/check/run/stored-evidence.js";
import type { CheckSelection } from "../../../dist/saved/check/selection/decisions.js";
import { SavedRunReader, type SavedRunReaderOptions } from "../../../dist/saved/read/reader.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { admissionOf, insertAdmission } from "../../../dist/store/saved/admitted/runs.js";
import type { decisions } from "../durable/decisions.js";
import { createTask } from "../durable/saves.js";

import { taskIdOf } from "./by-name.js";
import { askedTest, selectionOf } from "./checking.js";
import { staying } from "./checks.js";
import { openedWorkspace } from "./opened-checks.js";
import { id } from "./saving.js";
import { openSelectors, sealSelectors } from "./sealed-runs.js";
import { interfaceOf, objectOf } from "./selections.js";
import { answering } from "./stored-checks.js";

/** The epoch of an engine before the one that reads. */
const retained = "engine-retained";

export const source = `import type { Context } from "./types.js";
// As it was tested.
export default async (_: object, { tools }: Context) => ({ said: await tools.ask({}) });
`;
export const prompt = "Answer kindly.\n";

const plain = { type: "object" };
const plainEdits = [
  createTask("root", source, [
    { alias: "ask", select: "prompted" },
    { alias: "clock", select: "time/now" },
    { alias: "send", select: "mail/send", expected: { input: plain, output: plain } },
  ]),
  { ...createTask("prompted", prompt), driver: "inference", options: '{"model":"a/b"}' },
  createTask("unrelated", "export default () => ({ secret: 1 });\n"),
  { op: "createCase", taskName: "root", name: "one", inputText: '{"asked":1}', fixtures: [] },
  { op: "createCase", taskName: "root", name: "two", inputText: '{"asked":2}', fixtures: [] },
];

interface Admitting {
  readonly id?: string;
  readonly sealed?: string;
}

/** What is written by hand of a task, beside what the evidence has of it. */
const selectedTask = ({ subject }: CheckEvidence, name: string, bindings: SelectedTask["bindings"]): SelectedTask => {
  const member = subject.tasks.find(({ id }) => id === taskIdOf(name));
  if (!member?.product) {
    throw new Error("Not a prepared task: " + name);
  }
  const { id: taskId, version, driver, abi, digest, product } = member;
  return { id: taskId, version, name, driver, authored: digest, abi, product, bindings };
};

/** An installation with a root, a prompt that it calls and a task that it does not, or these, checked by the real checker. */
export async function admittingWorkspace(
  url: string,
  opening: ReturnType<typeof decisions>,
  edits: readonly unknown[] = plainEdits,
) {
  const clock = { id: id("b1"), name: "time/now" };
  const workspace = await openedWorkspace(url, opening, {
    ...answering(),
    builtins: () =>
      Promise.resolve({ generation: "1", tools: [{ ...clock, ...interfaceOf(objectOf({}), objectOf({})) }] }),
  });
  workspace.setContext({ builtins: [clock] });
  const { pool, saving } = workspace;
  const server = workspace.open(saving);
  const { result } = await server.save({ edits });
  await workspace.settled();
  const taskOf = (name: string) => id(result.tasks.find(({ taskId }) => taskId === taskIdOf(name))?.taskId ?? "");
  const versionOf = (name: string) => result.tasks.find(({ taskId }) => taskId === taskIdOf(name))?.versionId ?? "";
  const root = taskOf("root");
  const prompted = taskOf("prompted");
  const unrelated = taskOf("unrelated");
  const caseId = result.cases.find(({ name }) => name === "one")?.caseId ?? "";

  /** The evidence of a real check of this scope. */
  async function checked(scope: CheckSelection["scope"]) {
    const answer = await server.selections.check(selectionOf("ann", result.draftId, scope), staying());
    expect(answer).toMatchObject({ state: "checked" });
    const rows = (await workspace.evidence()).map(({ evidence }) => evidenceCodec.decode(evidence as Uint8Array));
    const evidence = rows.find(({ subject }) => subject.scope.kind === scope.kind);
    if (!evidence) {
      throw new Error("Nothing was proven: " + JSON.stringify(answer));
    }
    return evidence;
  }

  function selectorsOf(evidence: CheckEvidence, basis: RunSelectors["basis"]): RunSelectors {
    const { subject, context, checksum } = evidence;
    return {
      form: 1,
      epoch: retained,
      origin: "request",
      basis,
      settings: context.settings,
      snapshot: { id: result.draftId, membershipDigest: subject.membershipDigest },
      validation: { id: subject.attemptId, checksum },
      root,
      tasks: [
        selectedTask(evidence, "root", [
          { alias: "ask", target: { kind: "task", id: prompted }, name: "prompted", allowed: true },
          { alias: "clock", target: { kind: "builtin", id: clock.id }, name: clock.name, allowed: true },
          {
            alias: "send",
            target: { kind: "connection", id: id("c1"), tool: "send" },
            name: "mail/send",
            // A test did not ask to call it.
            allowed: basis.kind === "live",
          },
        ]),
        selectedTask(evidence, "prompted", []),
      ],
    };
  }

  /** What a test of the root with its first case is admitted with. */
  async function testSelectors() {
    const evidence = await checked(askedTest(root, { given: { caseId } }));
    const one = evidence.subject.cases.find(member => member.id === caseId);
    const { test } = evidence.context;
    if (!one || !test) {
      throw new Error("Not the evidence of a test");
    }
    const selected = { id: one.id, taskId: one.taskId, version: one.version, digest: one.digest };
    return selectorsOf(evidence, { kind: "test", ...test, case: selected });
  }

  /** What a run of the live root is admitted with, once the draft is published. */
  async function liveSelectors() {
    const evidence = await checked({ kind: "review" });
    await workspace.publish(evidence.subject.attemptId);
    const [live] = await workspace.rowsOf("SELECT live_activation AS id FROM quasit_workspace");
    return selectorsOf(evidence, { kind: "live", activationId: String(live?.id) });
  }

  /** Queue a run and keep its admission, in one transaction. */
  async function admit(selectors: RunSelectors, given: Admitting = {}) {
    const { id: runId = randomUUID(), sealed = await sealSelectors(runId, selectors) } = given;
    const options = { workflowName: "run", workflowID: runId, queueName: "never-received", appVersion: retained };
    await inTransaction({ client: opening.library(), decide: saving.decide }, async ({ db, enqueue }) => {
      const admission = { id: runId, digest: digestOf(sealed), selectors, automationId: null };
      await insertAdmission(db, { ...admission, actor: null, admittedAt: 1 });
      await enqueue(options, sealed);
    });
    return { id: runId, sealed };
  }

  /** Have the library's table hold this text as the input of the run. */
  async function storeInput(runId: string, text: string | null) {
    const values = [runId, text];
    const { rowCount } = await pool.query(
      "UPDATE dbos.workflow_input SET inputs = $2 WHERE workflow_uuid = $1",
      values,
    );
    expect(rowCount).toBe(1);
  }

  const sealedReads = await openSealedReads({ url });
  onTestFinished(() => sealedReads.close());
  const listWorkflows = vi.fn(sealedReads.listWorkflows);
  const statements: { readonly text: string; readonly values: readonly unknown[] }[] = [];
  const db: Queryable = {
    query: (text, values = []) => {
      statements.push({ text, values });
      return pool.query(text, [...values]);
    },
  };
  const limits = { maxConcurrent: 4, timeoutMs: 20_000 };

  const reader = (options: Partial<SavedRunReaderOptions> = {}) =>
    new SavedRunReader({
      admissionOf: runId => admissionOf(pool, runId),
      sealedInput: sealedInputReader({ listWorkflows }, limits),
      open: openSelectors,
      db,
      limits,
      ...options,
    });

  const source = (runId: string, taskId = root, options?: Partial<SavedRunReaderOptions>) =>
    reader(options).source({ runId, taskId, mayRead: () => Promise.resolve(true) });

  return {
    pool,
    saving,
    publish: workspace.publish,
    rowsOf: workspace.rowsOf,
    server,
    root,
    prompted,
    unrelated,
    versionOf,
    /** The other snapshot is the draft of today, and this the one that runs are admitted of. */
    snapshotId: result.draftId,
    storeInput,
    testSelectors,
    liveSelectors,
    admit,
    reader,
    /** What was asked of the library, and of the tables of the saved versions. */
    listWorkflows,
    statements,
    db,
    source,
    /** What is said of selectors that no admission writes, as if a run had been admitted with them. */
    forgedSource: (selectors: RunSelectors) => {
      const admission = {
        ...{ id: "forged", digest: digestOf("sealed"), selectors, automationId: null, isDeletionPlanned: false },
      };
      return source(admission.id, root, {
        admissionOf: () => Promise.resolve(admission),
        sealedInput: () => Promise.resolve({ sealed: "sealed" }),
        open: () => Promise.resolve(selectors),
      });
    },
  };
}

export type AdmittingWorkspace = Awaited<ReturnType<typeof admittingWorkspace>>;
