import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { getRequestListener } from "@hono/node-server";
import { expect, onTestFinished, vi } from "vitest";

import type { Sender } from "@quasit/api";
import type { SavedTask, WorkspaceHeads } from "@quasit/api/internal";

import { type SavedApi, savedApi } from "../../../dist/api/saved/app.js";
import { inView } from "../../../dist/durable/history/read-pool.js";
import { BodyReader } from "../../../dist/saved/input/reader.js";
import type { SavedServices } from "../../../src/api/saved/services.js";
import { saveContextOf } from "../../../src/saved/check/rules.js";
import type { Requesting } from "../../../src/saved/start/request.js";
import { membershipDigest } from "../../../src/saved/save/membership.js";
import type { PreparedSave } from "../../../src/saved/save/prepare.js";
import type { LinkedBinding } from "../../../src/saved/link/target.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { readHeads } from "../../../src/store/saved/draft/heads.js";
import { draftInserts } from "../../../src/store/saved/draft/write.js";
import { giveLabels } from "../../../src/store/saved/labels/store.js";
import { heldResponse } from "../api-document.js";
import type { decisions } from "../durable/decisions.js";
import { principal } from "../durable/saves.js";

import { producer } from "./body-streams.js";
import { installOn } from "./installed.js";
import { openedWorkspace } from "./opened-checks.js";
import { operationsOn } from "./operations.js";
import { stored } from "./saving.js";
import { startingWorkspace, type StartingWorkspace } from "./starting.js";

/** What an answer may leave out, and the test goes on with. */
export function there<Value>(value: Value | null | undefined): Value {
  if (value === undefined || value === null) {
    throw new Error("The answer left it out");
  }
  return value;
}

/** An answer that is no success, which a generated call does not give a type. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`Answered ${String(status)}: ${JSON.stringify(body)}`);
  }
}

/** The status and the whole body of an answer that has to be a refusal. */
export async function refusalOf(answering: Promise<unknown>) {
  const thrown: unknown = await answering.catch((error: unknown) => error);
  expect(thrown).toBeInstanceOf(Refused);
  const { status, body } = thrown as Refused;
  return { status, ...(body as { code: string; reason?: string; pointer?: string }) };
}

/** All that the process writes until the function that is answered ends it. */
export function watchedLogs() {
  const spies = [
    ...[process.stdout, process.stderr].map(stream => vi.spyOn(stream, "write").mockReturnValue(true)),
    ...(["log", "info", "warn", "error"] as const).map(level => vi.spyOn(console, level).mockReturnValue(undefined)),
  ];
  return () => {
    const written = spies.flatMap(spy => spy.mock.calls);
    vi.restoreAllMocks();
    return written;
  };
}

/** Sends over a socket of the loopback interface as `who`, and holds each answer to the document. */
export async function listening(app: SavedApi, who = principal) {
  const listener = getRequestListener(request => app.fetch(request, who), { overrideGlobalObjects: false });
  const server = createServer((request, response) => void listener(request, response));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  return senderTo((server.address() as AddressInfo).port);
}

/** Sends to this port of the loopback interface, and holds each answer to the document. */
export const senderTo =
  (port: number): Sender =>
  async (url, request) => {
    const answer = await fetch(`http://127.0.0.1:${String(port)}${url}`, request);
    const response = await heldResponse(request.method ?? "GET", url, answer);
    const body: unknown = await response.json();
    if (!response.ok) {
      throw new Refused(response.status, body);
    }
    return body;
  };

interface Given {
  readonly heads: WorkspaceHeads;
  /** The examples give no driver, and no tools. */
  readonly tasks: readonly (Omit<SavedTask, "driver" | "tools"> & { readonly tools?: readonly LinkedBinding[] })[];
  readonly cases?: readonly { readonly caseId: string; readonly versionId: string }[];
}

/** Put the workspace in the state that an example is given, under the IDs that it has there. */
export async function seed(db: Queryable, { heads, tasks, cases = [] }: Given) {
  const { members, authored } = stored({
    tasks: tasks.map(({ taskId, versionId, source, options, tools = [], ...contract }) => ({
      ...{ id: taskId, version: versionId, source, options, contract },
      tools,
    })),
    cases: cases.map(({ caseId, versionId, ...one }) => ({ ...one, id: caseId, version: versionId })) as never,
  });
  const made = <Member extends { readonly version: string }>(all: readonly Member[]) =>
    all.map(member => ({
      member,
      driver: "typescript",
      authored: authored.get(member.version as never) ?? new Uint8Array(),
    }));
  const draft = {
    ...{ draftId: heads.draftId, members, membershipDigest: membershipDigest(members) },
    ...{ newTasks: made(members.tasks), newCases: made(members.cases) },
  } as unknown as PreparedSave;
  for (const { sql, values } of draftInserts(draft)) {
    await db.query(sql, values);
  }
  await db.query(
    `WITH head AS (DELETE FROM quasit_workspace RETURNING live_activation)
     UPDATE quasit_activation SET id = $1 FROM head WHERE id = head.live_activation`,
    [heads.liveId],
  );
  await db.query(
    `INSERT INTO quasit_workspace (installation_id, restore_epoch, draft_snapshot, draft_seq, code_seq, live_activation,
       label_seq, visible_seq) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      ...[heads.installationId, heads.restoreEpoch, heads.draftId, heads.draftSeq, heads.codeSeq],
      ...[heads.liveId, heads.labelSeq, heads.visibleSeq],
    ],
  );
  const labels = tasks.map(({ taskId }) => ({ kind: "task" as const, id: taskId, name: taskId, setId: null }));
  await giveLabels(db, labels, { actor: principal, codeSeq: 0n });
}

/** Readers that fail, for those that a test does not put others in place of. */
const unreadable = () => Promise.reject(new Error("Nothing is read here"));
export const noRuns: SavedServices["runs"] = {
  list: unreadable,
  stats: unreadable,
  tokens: unreadable,
  read: unreadable,
  // These two never reject.
  selection: () => Promise.resolve({ state: "unavailable" }),
  source: () => Promise.resolve({ state: "unavailable" }),
  testResult: unreadable,
  stop: unreadable,
};

/** Polls that fail, likewise. */
const noPolls: SavedServices["polls"] = {
  poll: () => {
    throw new Error("Nothing is polled here");
  },
  stop: unreadable,
};

/** What the operations of every workspace are given alike, and the calls of its operations. */
async function served(
  given: Pick<SavedServices, "installationId" | "saving" | "operating" | "rules" | "checks" | "starting" | "readView">,
) {
  const { rules, checks } = given;
  const { decide, reads, receiptKey } = given.saving;
  const allowing = () => Promise.resolve(true);
  const services: SavedServices = {
    ...{ ready: () => true, reader: new BodyReader(), log: () => undefined },
    ...{ mayRead: allowing, mayReadRun: allowing, mayStart: allowing, mayStop: allowing, runs: noRuns, polls: noPolls },
    runsState: { state: "running" },
    notices: { blockers: () => undefined },
    tools: unreadable,
    providers: [],
    live: await installOn(given.saving),
    reviewing: {
      ...{ decide, reads, receiptKey, rules, checks, mayPublish: allowing },
      caseResults: () => Promise.resolve([]),
    },
    ...given,
  };
  const appWith = (others: Partial<SavedServices> = {}) => savedApi({ ...services, ...others });
  return {
    ...{ services, appWith, via: await listening(appWith()) },
    viaOf: (others?: Partial<SavedServices>, who?: string) => listening(appWith(others), who),
  };
}

/** The operations over the services of an installation, of which a test can put others in place. It starts no run. */
export async function apiWorkspace(
  url: string,
  opening: Pick<ReturnType<typeof decisions>, "openStores">,
  given?: Given,
) {
  const workspace = await openedWorkspace(url, opening);
  const { pool, session, rules, allowed, save, publish, hooks, settled } = workspace;
  allowed.add(principal);
  // Decisions go by the clock of Postgres then, as the reads do.
  await session.query("SELECT set_config('search_path', current_schema(), false)");
  if (given) {
    await seed(pool, given);
  }
  const checks = workspace.open(workspace.saving);
  const settings = operationsOn(workspace);
  const operations = await served({
    installationId: (await workspace.seen()).installationId,
    saving: { ...workspace.saving, contextOf: saveContextOf(rules), onSaved: () => void checks.draft.wake() },
    ...{
      operating: settings.operating,
      rules,
      checks: checks.selections,
      starting: { tools: [] as unknown } as Requesting,
    },
    readView: read => inView(pool, read),
  });
  return { ...{ pool, save, publish, hooks, settled, operations: settings }, ...operations };
}

/** The operations over an installation that can start runs, whose checker finds nothing wrong. */
export const apiOfStarts = async (url: string, opening: ReturnType<typeof decisions>) =>
  apiOn(await startingWorkspace(url, opening));

/** As `apiOfStarts`, over this installation. */
export async function apiOn<
  Workspace extends Pick<StartingWorkspace, "pool" | "requesting" | "checks" | "saving" | "operating">,
>(workspace: Workspace) {
  const { pool, requesting, checks, saving, operating } = workspace;
  const { installationId } = await readHeads(pool);
  const rules = { mayCheck: () => Promise.resolve(true), contextOf: requesting.contextOf };
  const operations = await served({
    ...{ installationId, saving, operating, rules, checks: checks.selections, starting: requesting },
    readView: read => inView(pool, read),
  });
  return { ...workspace, ...operations };
}

/** What the app answers somebody who asks for a path. */
export const answered = async (app: SavedApi, path: string, request: RequestInit = {}) =>
  app.fetch(new Request(`http://localhost${path}`, request), principal);

/** Post a body of which each part is given only when it is asked for, and say how often one was. */
export async function posted(app: SavedApi, path: string, parts: readonly string[], type = "application/json") {
  const { stream, seen } = producer(parts);
  const response = await answered(app, path, {
    ...{ method: "POST", body: stream, duplex: "half" },
    headers: { "Content-Type": type },
  });
  return { status: response.status, body: await response.json(), pulls: seen.pulls };
}
