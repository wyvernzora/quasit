import { randomUUID } from "node:crypto";

import { expect } from "vitest";

import { inTransaction } from "../../../dist/durable/admission/transaction.js";
import type { DescribedTool } from "../../../src/durable/admission/terms.js";
import { type CheckContext, checkersVersion } from "../../../src/saved/check/context.js";
import type { ExplicitScope } from "../../../src/saved/check/queue.js";
import { sealed } from "../../../src/saved/check/run/evidence.js";
import { digestOfSubject } from "../../../src/saved/check/run/subject.js";
import { issueSaveWindow } from "../../../src/saved/commands/accept.js";
import { BodyReader } from "../../../dist/saved/input/reader.js";
import { PreparationCoordinator } from "../../../src/saved/prepare/attempt/coordinator.js";
import { preparationLimits } from "../../../src/saved/prepare/limits.js";
import { prepareTask } from "../../../src/saved/prepare/task.js";
import { admitStart } from "../../../dist/saved/start/admit.js";
import { acceptStart } from "../../../dist/saved/start/command/accept.js";
import { prepareStart } from "../../../dist/saved/start/prepare.js";
import type { Requesting } from "../../../src/saved/start/request.js";
import type { PreparedStart, RequestedStart, Start } from "../../../src/saved/start/start.js";
import { taskFormats } from "../../../src/server/drivers.js";
import { occupancySchema } from "../../../src/store/occupancy/schema.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { readHeads } from "../../../src/store/saved/draft/heads.js";
import { activatedPair, settingsRow } from "../../../src/store/saved/operations/live.js";
import { requestIdOf } from "../../../src/store/saved/receipts/request-id.js";
import { evidenceBytes, insertEvidence } from "../../../src/store/saved/validation/evidence.js";
import { decodeSettings } from "../../../src/saved/activate/settings/form.js";
import { builtRing } from "../durable/built-ring.js";
import type { decisions } from "../durable/decisions.js";
import { completed as completedSave, createTask, principal } from "../durable/saves.js";

import { producer } from "./body-streams.js";
import { completed, madeBy, mail, operatingWorkspace, token } from "./operations.js";
import { id, key } from "./saving.js";
import { storedSubject } from "./stored-checks.js";

export const epoch = "engine-of-saved-runs";

const plain = { type: "object" };
const clock: DescribedTool = {
  contract: { name: "time/now", description: "Tell the time", input: plain, output: plain },
};
export const clockId = id("b1");

const takingItems = {
  inputSchemaText: JSON.stringify({
    type: "object",
    properties: { items: { type: "array", items: plain }, tone: { type: "string" } },
  }),
};
const source = "export default () => ({});\n";
const edits = [
  { ...createTask("greet", source, [{ alias: "send", select: "mail/send" }]), ...takingItems },
  createTask("told", source),
  {
    ...createTask("letters", source),
    outputSchemaText: '{"type":"object","properties":{"items":{"type":"array"}}}',
  },
  createTask("timed", source, [
    { alias: "clock", select: "time/now" },
    { alias: "send", select: "mail/send" },
    { alias: "ask", select: "prompted" },
  ]),
  { ...createTask("prompted", "Answer kindly.\n"), driver: "inference", options: '{"model":"a/b"}' },
  { op: "createCase", taskName: "timed", name: "one", inputText: '{"asked":1}', fixtures: [] },
];
const server = { op: "setServer", limits: {}, captureConversation: false, maxSessions: null };
const daily = {
  ...{ op: "setWorkflow", name: "daily", enabled: true, input: { tone: "kind" }, overlap: false },
  producer: { kind: "schedule", cron: "0 8 * * *", timezone: "UTC" },
};

type Opening = Pick<ReturnType<typeof decisions>, "openStores" | "library">;
type Stores = Awaited<ReturnType<Opening["openStores"]>>["stores"];
type Workspace = Awaited<ReturnType<typeof operatingWorkspace>>;

/** What a check is made in now, which a test can change but for the settings. */
function checkedIn({ operating }: Workspace) {
  const present = {
    generations: { policy: "1", permissions: "1", credentials: "1", builtins: "1" },
    /** Of the one test that a check is told of. */
    test: undefined as CheckContext["test"],
  };
  const contextOf = async (session: Queryable, { kind }: Pick<ExplicitScope, "kind"> | { kind: "save" }) => {
    const { settingsId } = await activatedPair(session, (await readHeads(session)).liveId);
    const stored = await settingsRow(session, settingsId);
    const context = await operating.contextOf(session, decodeSettings(stored));
    return {
      ...{ ...context, generations: present.generations, settings: { id: stored.id, digest: stored.digest } },
      ...(kind === "test" && present.test && { test: present.test }),
    };
  };
  return { present, contextOf };
}

/** Keep evidence that the draft was checked so, and answer the ID of it. */
async function keepEvidence(
  { pool, draftId }: { readonly pool: Workspace["pool"]; readonly draftId: string },
  context: CheckContext,
  scope: ExplicitScope,
) {
  const subject = { ...(await storedSubject(pool, { snapshotId: draftId, scope, context })), attemptId: randomUUID() };
  const checkedAt = Date.now();
  const times = { checkedAt, expiresAt: checkedAt + 3_600_000 };
  const parts = { subject, subjectDigest: digestOfSubject(subject), checkersVersion, context, outstanding: [] };
  const evidence = sealed({ ...parts, ...times });
  await insertEvidence(pool, evidence, evidenceBytes(evidence));
  return subject.attemptId;
}

/** Save the tasks, prepare them as the server does and make them live by a check of all of them. */
async function publishAll(workspace: Workspace, contextOf: ReturnType<typeof checkedIn>["contextOf"]) {
  const { pool, operating, save, publish } = workspace;
  const { result } = completedSave(await save({ edits }));
  const prepare = (request: Parameters<typeof prepareTask>[0]) =>
    Promise.resolve(prepareTask(request, taskFormats, preparationLimits));
  const { draftId } = result;
  await new PreparationCoordinator({ decide: operating.decide, reads: pool, prepare }).prepare({
    ...{ snapshotId: draftId, tasks: "all" },
  });
  const scope = { kind: "review" } as const;
  await publish(await keepEvidence({ pool, draftId }, await contextOf(pool, scope), scope));
  const taskIds = Object.fromEntries(result.tasks.map(({ name, taskId }) => [name, id(taskId)]));
  const versions = Object.fromEntries(result.tasks.map(({ name, versionId }) => [name, versionId]));
  return { draftId, taskIds, versions, caseId: result.cases[0]?.caseId ?? "" };
}

/**
 * An installation with a workflow whose task sends mail, a task for failures, a source and one to test, all of it
 * installed. What is queued is never executed.
 */
export async function startingWorkspace(url: string, opening: Opening) {
  const workspace = await operatingWorkspace(url, opening);
  const { pool, change, offer, isReady } = workspace;
  await pool.query(occupancySchema);
  const installing = async (...changes: readonly unknown[]) => {
    const { result } = completed(await change(changes));
    await workspace.installed();
    return madeBy(result);
  };
  const [mailId = ""] = await installing(mail, token);
  offer(mailId, "mail", [{ id: clockId, name: clock.contract.name }]);
  workspace.answers.set(mailId, {
    ...{ state: "listed", destination: mail.address, contracts: "1" },
    tools: [{ tool: "send", description: "", input: plain, output: plain }],
  });
  const { present, contextOf } = checkedIn(workspace);
  const { draftId, taskIds, versions, caseId } = await publishAll(workspace, contextOf);
  const taskOf = (name: string) => taskIds[name] ?? id("");
  const [workflowId = ""] = await installing(
    { ...daily, taskId: taskOf("greet") },
    { ...server, failureTaskId: taskOf("told") },
  );

  /** What the server with these stores starts runs with. */
  const requestingOn = ({ decide }: Pick<Stores, "decide">): Requesting => ({
    ...{ reads: pool, keys: builtRing, epoch, receiptKey: key, contextOf },
    tools: [{ id: clockId, tool: clock }],
    gates: { prepare: gates => (gates.every(isReady) ? { release: () => undefined } : undefined) },
    transact: work => inTransaction({ client: opening.library(), decide }, work),
    mayStart: (_, actor) => Promise.resolve(actor === principal),
  });
  const requesting = requestingOn(workspace.stores);

  /** A command with a nonce of its own. */
  async function command(start: RequestedStart) {
    const { installationId, restoreEpoch } = await readHeads(pool);
    const window = issueSaveWindow(key, { restoreEpoch, principal, now: Date.now() });
    const body = JSON.stringify({ installationId, restoreEpoch, requestId: requestIdOf(window, randomUUID()), start });
    const input = { signal: new AbortController().signal, stream: producer([body]).stream };
    return acceptStart(new BodyReader(), input, { principal, installationId });
  }

  async function prepared(start: Start, runId: string = randomUUID()): Promise<PreparedStart> {
    const preparing = await prepareStart(requesting, runId, start);
    expect(preparing).toMatchObject({ state: "ready" });
    return (preparing as Extract<typeof preparing, { state: "ready" }>).run;
  }

  return {
    ...workspace,
    ...{
      requesting,
      requestingOn,
      command,
      prepared,
      installing,
      mailId,
      workflowId,
      taskOf,
      versions,
      caseId,
      draftId,
    },
    checked: { present, contextOf },
    /** Evidence that a test of this scope was checked with what `checked.present` has. */
    proven: async (scope: ExplicitScope) => keepEvidence({ pool, draftId }, await contextOf(pool, scope), scope),
    setWorkflow: (given: Readonly<Record<string, unknown>>) =>
      installing({ ...daily, workflowId, taskId: taskOf("greet"), ...given }),
    admit: (run: PreparedStart) => requesting.transact(transaction => admitStart(transaction, requesting, run)),
    /** What is there of runs, each as the library and the admission have it. */
    runs: async () => {
      const { rows } =
        await pool.query(`SELECT run_id AS id, actor, workflow_id AS "workflowId", status.queue_name AS queue,
          status.application_version AS epoch, status.attributes, status.status,
          (SELECT phase FROM quasit_workflow_occupancy WHERE execution_id = run_id) AS phase
        FROM quasit_run_admission LEFT JOIN dbos.workflow_status AS status ON workflow_uuid = run_id ORDER BY admitted_at`);
      return rows as Record<string, unknown>[];
    },
  };
}

export type StartingWorkspace = Awaited<ReturnType<typeof startingWorkspace>>;
