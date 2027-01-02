import { expect, onTestFinished } from "vitest";

import type { JsonObject } from "@quasit/core";

import { serveMcp } from "../../../../driver-mcp/test/mcp-server.js";
import { installGuarded } from "../../../dist/durable/discovery/sending/drivers.js";
import { openSavedHost, type SavedDurableHost } from "../../../dist/durable/host/open.js";
import { sealedSecretStore } from "../../../dist/sealing/secret-store.js";
import { postgresKeyValueStore } from "../../../dist/store/key-values/store.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { postgresSecretStore } from "../../../dist/store/secrets/store.js";
import { privateTools } from "../../../src/engine/tools/private/state.js";
import type { Start } from "../../../src/saved/start/start.js";
import { builtRing } from "../durable/built-ring.js";
import { durableProcess } from "../durable/child.js";
import type { decisions } from "../durable/decisions.js";
import { outputOf } from "../durable/evaluated.js";
import { model, modelKey } from "../durable/model-server.js";
import { keyedInference, sendingTo } from "../durable/provider-client.js";
import { completed as completedSave, createTask, principal as actor } from "../durable/saves.js";

import { nameOfTask, taskIdOf } from "./by-name.js";
import { mail, secretKey, token } from "./operations.js";
import { id } from "./saving.js";
import { epoch, startingWorkspace, type StartingWorkspace, takingItems } from "./starting.js";

const plain = { type: "object" } as const;
/** The server's own tools that change something. */
export const changingIds = { "kv/set": id("b4"), "lease/claim": id("b5"), "lease/release": id("b6") } as const;

/**
 * A server on loopback with the tool `send`, which answers with what it was sent once `onSend` has settled. `listed`
 * resolves as it tells its tools for the first time.
 */
export async function mailServer() {
  const present = { onList: () => Promise.resolve(), onSend: () => Promise.resolve() };
  const calls: { readonly input: JsonObject; readonly credential: string | undefined }[] = [];
  const send = {
    definition: { name: "send", description: "", inputSchema: plain, outputSchema: plain },
    call: async (input: JsonObject) => {
      calls.push({ input, credential: server.received.at(-1)?.authorization });
      await present.onSend();
      return { content: [], structuredContent: { got: input } };
    },
  };
  const first = Promise.withResolvers<undefined>();
  const onList = async () => {
    await present.onList();
    first.resolve(undefined);
  };
  const server = await serveMcp([send], { onList });
  /** Do this while the tools are listed or a letter is sent for that time. */
  const meanwhile = (
    work: () => Promise<unknown>,
    [event, nth]: readonly [keyof typeof present, number] = ["onSend", 1],
  ) => {
    let seen = 0;
    present[event] = async () => {
      seen += 1;
      await (seen === nth && work());
    };
  };
  const { url, stop } = server;
  const asked = () => server.received.length;
  return { present, meanwhile, calls, url, stop, asked, listed: first.promise };
}

const errand = `import type { Context } from "./types.js";
export default async (input: any, { tools }: Context) => {
  const child = await tools.child(input);
  const sent = await tools.send(input);
  await tools.keep({ key: "k", value: { n: 1 } });
  return { child, sent, kept: await tools.kept({ key: "k" }) };
};
`;
/** Answers with what came of two letters, also of one that could not be sent. */
const letters = `export default async (input: object, { tools }: any) => {
  const sent = () => tools.send(input).then(() => "sent", (error: Error) => error.message);
  return { first: await sent(), second: await sent() };
};
`;
/** As `letters`, with a lease of three seconds that it never gives back. */
const lent = `export default async (input: object, { tools }: any) => {
  await tools.claim({ entries: [{ key: "work" }], ttlSeconds: 3 });
  const sent = () => tools.send(input).then(() => "sent", (error: any) => error.code);
  return { first: await sent(), second: await sent() };
};
`;
/** Answers as its clerk does, or with the code of its failure. If it is `lent`, it has a lease of one second by then. */
const asking = `export default async (input: any, { tools }: any) => {
  await (input.lent && tools.claim({ entries: [{ key: "work" }], ttlSeconds: 1 }));
  return tools.clerk(input).catch((error: any) => ({ code: error.code }));
};
`;
export const inferenceTask = (name: string, of: string, tools: readonly unknown[] = []) => ({
  ...createTask(name, "Send a letter, then answer.\n", tools),
  ...{ driver: "inference", options: JSON.stringify({ model: of }) },
});
/** Hands on the notice of a failure. */
const notify = `import type { Context } from "./types.js";
export default (notice: any, { tools }: Context) => tools.send(notice);
`;
const inNotes = { with: { namespace: "notes" } };
const edits = [
  createTask("copy", "export default (input: any) => input;\n"),
  {
    ...createTask("errand", errand, [
      { alias: "child", select: "copy" },
      { alias: "send", select: "mail/send" },
      { alias: "keep", select: "kv/set", ...inNotes },
      { alias: "kept", select: "kv/get", ...inNotes },
    ]),
    ...takingItems,
  },
  createTask("pair", letters, [{ alias: "send", select: "mail/send" }]),
  createTask("lent", lent, [
    { alias: "claim", select: "lease/claim" },
    { alias: "send", select: "mail/send" },
  ]),
  createTask("ticking", "export default (_: object, { tools }: any) => tools.clock({});\n", [
    { alias: "clock", select: "time/now" },
  ]),
  inferenceTask("clerk", model, [{ alias: "send", select: "mail/send" }]),
  createTask("asking", asking, [
    { alias: "claim", select: "lease/claim" },
    { alias: "clerk", select: "clerk" },
  ]),
  createTask("single", "export default () => ({ done: true });\n"),
  { ...createTask("throwing", "export default (): any => { throw new Error('Not today'); };\n"), ...takingItems },
  createTask("notify", notify, [{ alias: "send", select: "mail/send" }]),
  { op: "createCase", taskName: "errand", name: "sending", inputText: '{"z":1,"a":{"y":2,"b":3}}', fixtures: [] },
  { op: "createCase", taskName: "errand", name: "losing", inputText: "{}", fixtures: [] },
];

/** What the settings of the mail connection are changed to. */
type Mail = Readonly<Record<string, unknown>>;

/** An installation whose runs send letters to a server on loopback, with tasks for them and `own`, all of it live. */
export async function runningWorkspace(
  url: string,
  opening: ReturnType<typeof decisions>,
  own: readonly unknown[] = [],
) {
  const server = await mailServer();
  const workspace = await startingWorkspace(url, opening);
  const { answers, installing, mailId, offer, operating, proven, publish, requesting, save, automationId } = workspace;
  const more = Object.entries(changingIds).flatMap(([name, toolId]) => {
    const tool = privateTools.get(name);
    return tool ? [{ id: toolId, tool }] : [];
  });
  const tools = [...requesting.tools, ...more];
  Object.assign(requesting, { tools });
  const contracts = tools.map(({ id: toolId, tool: { contract } }) => ({ ...contract, id: toolId }));
  Object.assign(operating.contracts, {
    builtins: (ids: readonly string[]) =>
      Promise.resolve({ generation: "1", tools: contracts.filter(one => ids.includes(one.id)) }),
  });
  offer(
    mailId,
    "mail",
    tools.map(({ id: toolId, tool }) => ({ id: toolId, name: tool.contract.name })),
  );
  const connection: Mail = { ...mail, connectionId: mailId, driver: "mcp", address: server.url };
  const listed = { tool: "send", description: "", input: plain, output: plain };
  answers.set(mailId, { state: "listed", destination: server.url, contracts: "1", tools: [listed] });
  await installing({ op: "switchAutomation", automationId, enabled: false }, connection, token);
  const { result } = completedSave(await save({ edits: [...edits, ...own] }));
  await publish(await proven(undefined, result.draftId));
  const taskIds = new Map(result.tasks.map(({ taskId }) => [nameOfTask(taskId), id(taskId)]));
  const versionOf = (name: string) => result.tasks.find(({ taskId }) => taskId === taskIdOf(name))?.versionId ?? "";
  const taskOf = (name: string) => taskIds.get(name) ?? workspace.taskOf(name);
  const cases = new Map(result.cases.map(({ name, caseId, versionId }) => [name, { caseId, versionId }]));
  const caseOf = (name: string) => cases.get(name) ?? { caseId: "", versionId: "" };
  const provenHere = (scope?: Parameters<typeof proven>[0], snapshotId = result.draftId) => proven(scope, snapshotId);
  const saved = { draftId: result.draftId, caseOf, taskOf, versionOf };
  const live = { ...saved, connection, proven: provenHere };
  // The library looks for the tables of the server where its URL leads.
  const { connectionString = "" } = workspace.pool.options;
  return { ...workspace, ...live, server, url: connectionString, keyValues: postgresKeyValueStore(workspace.pool) };
}

export type RunningWorkspace = Awaited<ReturnType<typeof runningWorkspace>>;

/** Its members are in an order of their own. */
export const input = { z: 1, a: { y: 2, b: 3 } };

export const startOf = ({ taskOf }: Pick<StartingWorkspace, "taskOf">, name = "errand"): Start => ({
  ...{ kind: "task", taskId: taskOf(name), input, actor },
});

/** Admit a run and queue it, as the server does. Answers its ID. */
export async function queued({ admit, prepared }: StartingWorkspace, start: Start) {
  const run = await prepared(start);
  expect(await admit(run)).toMatchObject({ state: "admitted" });
  return run.admission.id;
}

const secretsOf = (session: Queryable) => sealedSecretStore(postgresSecretStore(session), secretKey);

/** What the server with the lock of these stores carries out saved runs with, and what its log has. */
async function savedHost({ operating, pool, keyValues, requesting }: RunningWorkspace) {
  const installation = await installGuarded({ decide: operating.decide, secretsOf });
  // As in the server, so that a change of the settings is installed here.
  Object.assign(operating, { gates: installation.gates });
  onTestFinished(() => installation.close());
  const log: unknown[] = [];
  const inference = await keyedInference(modelKey);
  onTestFinished(() => inference.close());
  const host: SavedDurableHost = {
    ...{ keys: builtRing, db: pool, connections: installation, keyValues, tools: requesting.tools },
    changes: { sessions: pool },
    inference,
    log: entry => log.push(entry),
  };
  return { host, log };
}

interface Launching {
  readonly epoch?: string;
  readonly hold?: boolean;
  readonly provider?: { readonly url: string; readonly before?: () => Promise<unknown> };
}

/**
 * Open the runs of an installation in this process, none of which begins before they are told to. Each request to a
 * model goes to `provider` in place of its own, once `before` has settled.
 */
export async function launched(
  workspace: RunningWorkspace,
  given: Partial<SavedDurableHost> = {},
  { provider, ...launch }: Launching = {},
) {
  const { host, log } = await savedHost(workspace);
  const options = { url: workspace.url, epoch, pollingIntervalMs: 20, ...launch };
  const replaced = provider && { sender: () => sendingTo(provider.url, provider.before) };
  const runs = await openSavedHost({ ...host, ...given }, options, replaced);
  onTestFinished(async () => {
    await runs.close(0);
  });
  return {
    ...{ runs, log, host, connections: host.connections },
    output: async (runId: string) => outputOf(runId, await runs.result(runId)),
  };
}

/** Carry out the runs of an installation in this process, which takes them off the queues at once. */
export async function carryingOut(...opening: Parameters<typeof launched>) {
  const carrying = await launched(...opening);
  carrying.runs.ready();
  return carrying;
}

/** A process with runs of this installation, which it takes off the queues at once. */
export async function otherProcess({ requesting, url }: RunningWorkspace) {
  const other = durableProcess();
  const tools = Object.fromEntries(requesting.tools.map(one => [one.id, one.tool.contract.name]));
  await other.ask("savedHost", "", { url, epoch, tools });
  return other;
}
