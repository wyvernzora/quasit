import { randomUUID } from "node:crypto";

import { expect, onTestFinished } from "vitest";

import { inTransaction } from "../../../dist/durable/admission/transaction.js";
import type { DescribedTool } from "../../../src/durable/admission/terms.js";
import { savedChecks } from "../../../src/saved/check/open.js";
import type { CheckRules } from "../../../src/saved/check/rules.js";
import type { CheckSelection } from "../../../src/saved/check/selection/decisions.js";
import { issueSaveWindow } from "../../../src/saved/commands/accept.js";
import { privateTools } from "../../../src/engine/tools/private/state.js";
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
import type { Queryable } from "../../../src/store/queryable.js";
import { readHeads } from "../../../src/store/saved/draft/heads.js";
import { activatedPair, settingsRow } from "../../../src/store/saved/operations/live.js";
import { requestIdOf } from "../../../src/store/saved/receipts/request-id.js";
import { decodeSettings } from "../../../src/saved/activate/settings/form.js";
import { builtRing } from "../durable/built-ring.js";
import type { decisions } from "../durable/decisions.js";
import { completed as completedSave, createTask, principal } from "../durable/saves.js";

import { producer } from "./body-streams.js";
import { nameOfTask } from "./by-name.js";
import { selectionOf } from "./checking.js";
import { checker, staying } from "./checks.js";
import { completed, madeBy, mail, operatingWorkspace, token } from "./operations.js";
import { id, key } from "./saving.js";

export const epoch = "engine-of-saved-runs";

const plain = { type: "object" };
const clock: DescribedTool = {
  contract: { name: "time/now", description: "Tell the time", input: plain, output: plain },
};
export const clockId = id("b1");
/** A tool that has a private version for tests, which the clock has not. */
export const storeId = id("b2");
const stored = privateTools.get("kv/get") ?? clock;

/** What a task takes that an automation starts. */
export const takingItems = {
  inputSchemaText: JSON.stringify({
    type: "object",
    properties: { items: { type: "array", items: plain }, tone: { type: "string" } },
  }),
};
const source = "export default () => ({});\n";
/** A task that answers with what it was given and what each of its tools gave. */
const callingAll = `export default async (input: object, { tools }: any) => ({
  ...{ input, child: await tools.child(input), sent: await tools.send(input) },
  kept: await tools.kept({ key: "k" }),
});
`;
const fixtures = [
  { kind: "recorded", select: "mail/send", inputText: '{"z":1,"a":{"y":2,"b":3}}', outputText: '{"sent":"recorded"}' },
  { kind: "mock", select: "mail/send", outputText: '{"sent":"mock"}' },
];
const edits = [
  { ...createTask("greet", source, [{ alias: "send", select: "mail/send" }]), ...takingItems },
  createTask("told", source),
  {
    ...createTask("letters", source),
    ...takingItems,
    outputSchemaText: '{"type":"object","properties":{"items":{"type":"array"}}}',
  },
  createTask("timed", source, [
    { alias: "clock", select: "time/now" },
    { alias: "send", select: "mail/send" },
    { alias: "ask", select: "prompted" },
    { alias: "stored", select: "kv/get", with: { namespace: "notes" } },
  ]),
  { ...createTask("prompted", "Answer kindly.\n"), driver: "inference", options: '{"model":"a/b"}' },
  { op: "createCase", taskName: "timed", name: "one", inputText: '{"asked":1}', fixtures: [] },
  createTask("echo", "export default (input: object) => input;\n"),
  createTask("round", callingAll, [
    { alias: "child", select: "echo" },
    { alias: "send", select: "mail/send" },
    { alias: "kept", select: "kv/get", with: { namespace: "notes" } },
  ]),
  { op: "createCase", taskName: "round", name: "answered", inputText: '{"z":1,"a":{"y":2,"b":3}}', fixtures },
];
const server = { op: "setServer", limits: {}, captureConversation: false, maxSessions: null };
const daily = {
  ...{ op: "setAutomation", name: "daily", enabled: true, input: { tone: "kind" }, overlap: false },
  producer: { kind: "schedule", cron: "0 8 * * *", timezone: "UTC" },
};

type Opening = Pick<ReturnType<typeof decisions>, "openStores" | "library">;
type Stores = Awaited<ReturnType<Opening["openStores"]>>["stores"];
type Workspace = Awaited<ReturnType<typeof operatingWorkspace>>;

/** What a check is made in now, which a test can change but for the settings. */
function checkedIn({ operating }: Workspace) {
  const present = { generations: { policy: "1", permissions: "1", credentials: "1", builtins: "1" } };
  const contextOf = async (session: Queryable) => {
    const { settingsId } = await activatedPair(session, (await readHeads(session)).liveId);
    const stored = await settingsRow(session, settingsId);
    const context = await operating.contextOf(session, decodeSettings(stored));
    return { ...context, generations: present.generations, settings: { id: stored.id, digest: stored.digest } };
  };
  return { present, contextOf };
}

/** The checks of the installation, whose checker finds nothing wrong, and the preparation that they share. */
function checksOf({ pool, operating: { decide } }: Workspace, contextOf: CheckRules["contextOf"]) {
  const prepare = (request: Parameters<typeof prepareTask>[0]) =>
    Promise.resolve(prepareTask(request, taskFormats, preparationLimits));
  const checks = savedChecks({
    ...{ decide, reads: pool, checker: { check: ({ subject }) => checker()(subject) } },
    rules: { mayCheck: (_, actor) => Promise.resolve(actor === principal), contextOf },
    preparation: new PreparationCoordinator({ decide, reads: pool, prepare }),
    onFailure: () => undefined,
  });
  onTestFinished(() => checks.close());
  return checks;
}

/** Save the tasks, and make them live by a check of all of them. */
async function publishAll({ save, publish }: Workspace, { selections }: ReturnType<typeof checksOf>) {
  const { result } = completedSave(await save({ edits }));
  const { draftId } = result;
  /** The ID of the evidence that a check of this scope has left. */
  const proven = async (scope?: CheckSelection["scope"], snapshotId = draftId) => {
    const checked = await selections.check(selectionOf(principal, snapshotId, scope), staying());
    expect(checked).toMatchObject({ state: "checked", validation: {} });
    return checked.state === "checked" ? (checked.validation?.validationId ?? "") : "";
  };
  await publish(await proven());
  const taskIds = Object.fromEntries(result.tasks.map(({ taskId }) => [nameOfTask(taskId), id(taskId)]));
  const versions = Object.fromEntries(result.tasks.map(({ taskId, versionId }) => [nameOfTask(taskId), versionId]));
  const cases = Object.fromEntries(result.cases.map(({ name, caseId, versionId }) => [name, { caseId, versionId }]));
  return { draftId, taskIds, versions, cases, caseId: cases.one?.caseId ?? "", proven };
}

/**
 * An installation with an automation whose task sends mail, a task for failures, a source and one to test, all of it
 * installed. What is queued is never executed.
 */
export async function startingWorkspace(url: string, opening: Opening) {
  const workspace = await operatingWorkspace(url, opening);
  const { pool, change, offer, isAbsent, isReady } = workspace;
  const installing = async (...changes: readonly unknown[]) => {
    const { result } = completed(await change(changes));
    await workspace.installed();
    return madeBy(result);
  };
  const [mailId = ""] = await installing(mail, token);
  const tools = [
    { id: clockId, tool: clock },
    { id: storeId, tool: stored },
  ];
  offer(
    mailId,
    "mail",
    tools.map(({ id: toolId, tool }) => ({ id: toolId, name: tool.contract.name })),
  );
  workspace.answers.set(mailId, {
    ...{ state: "listed", destination: mail.address, contracts: "1" },
    tools: [{ tool: "send", description: "", input: plain, output: plain }],
  });
  const { present, contextOf } = checkedIn(workspace);
  const checks = checksOf(workspace, contextOf);
  const { taskIds, ...published } = await publishAll(workspace, checks);
  const taskOf = (name: string) => taskIds[name] ?? id("");
  const [automationId = ""] = await installing(
    { ...daily, taskId: taskOf("greet") },
    { ...server, failureTaskId: taskOf("told") },
  );

  /** What the server with these stores starts runs with. */
  const requestingOn = ({ decide }: Pick<Stores, "decide">): Requesting => ({
    ...{ reads: pool, keys: builtRing, epoch, receiptKey: key, contextOf },
    tools,
    gates: { prepare: gates => (gates.every(isReady) ? { release: () => undefined } : undefined), isAbsent },
    transact: work => inTransaction({ client: opening.library(), decide }, work),
    mayStart: (_, actor) => Promise.resolve(actor === principal),
    toolsOf: ({ id: connectionId }) => {
      const told = workspace.answers.get(connectionId);
      return told && told.state !== "unknown" ? told.tools : [];
    },
  });
  const requesting = requestingOn(workspace.stores);

  /** What every command says of the installation, with a nonce of its own. */
  async function stamp() {
    const { installationId, restoreEpoch } = await readHeads(pool);
    const window = issueSaveWindow(key, { restoreEpoch, principal, now: Date.now() });
    return { installationId, restoreEpoch, requestId: requestIdOf(window, randomUUID()) };
  }

  async function command(start: RequestedStart) {
    const stamped = await stamp();
    const body = JSON.stringify({ ...stamped, start });
    const input = { signal: new AbortController().signal, stream: producer([body]).stream };
    return acceptStart(new BodyReader(), input, { principal, installationId: stamped.installationId });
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
      stamp,
      command,
      prepared,
      installing,
      mailId,
      automationId,
      taskOf,
    },
    ...published,
    checks,
    checked: { present },
    setAutomation: (given: Readonly<Record<string, unknown>>) =>
      installing({ ...daily, automationId, taskId: taskOf("greet"), ...given }),
    admit: (run: PreparedStart) => requesting.transact(transaction => admitStart(transaction, requesting, run)),
    /** What is there of runs, each as the library and the admission have it. */
    runs: async () => {
      const { rows } =
        await pool.query(`SELECT run_id AS id, actor, workflow_id AS "automationId", status.queue_name AS queue,
          status.application_version AS epoch, status.attributes, status.status,
          (SELECT phase FROM quasit_workflow_occupancy WHERE execution_id = run_id) AS phase
        FROM quasit_run_admission LEFT JOIN dbos.workflow_status AS status ON workflow_uuid = run_id ORDER BY admitted_at`);
      return rows as Record<string, unknown>[];
    },
  };
}

export type StartingWorkspace = Awaited<ReturnType<typeof startingWorkspace>>;
