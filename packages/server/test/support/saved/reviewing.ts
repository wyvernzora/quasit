import { randomUUID } from "node:crypto";

import { onTestFinished } from "vitest";

import { issueSaveWindow } from "../../../src/saved/commands/accept.js";
import { BodyReader } from "../../../src/saved/input/reader.js";
import { acceptPublication } from "../../../src/saved/publish/command.js";
import { acceptReview } from "../../../src/saved/review/command.js";
import { openReview } from "../../../src/saved/review/open.js";
import type { OpenedReview, OpeningOutcome } from "../../../src/saved/review/opened.js";
import type { CaseResult, Reviewing } from "../../../src/saved/review/reviewing.js";
import { requestIdOf } from "../../../src/store/saved/receipts/request-id.js";
import type { decisions } from "../durable/decisions.js";
import { completed } from "../durable/saves.js";
import { openPool } from "../store/database.js";

import { producer } from "./body-streams.js";
import { checker, checkWorkspace } from "./checks.js";
import { key } from "./saving.js";

const bodyOf = (sent: unknown) => ({
  signal: new AbortController().signal,
  stream: producer([JSON.stringify(sent)]).stream,
});

/** Accept a request as a client could send it. */
export const acceptReviewOf = (sent: unknown, principal = "ann") =>
  acceptReview(new BodyReader(), bodyOf(sent), principal);
export const acceptPublicationOf = (sent: unknown, principal = "ann") =>
  acceptPublication(new BodyReader(), bodyOf(sent), principal);

/** What was opened. Any other outcome fails the test. */
export function opened(outcome: OpeningOutcome): OpenedReview {
  if (outcome.state !== "completed") {
    throw new Error("Nothing was opened: " + JSON.stringify(outcome, ["state", "reason"]));
  }
  return outcome.result;
}

/** An installation whose selections are reviewed by people that a test can take the permission from. */
export async function reviewWorkspace(url: string, opening: Pick<ReturnType<typeof decisions>, "openStores">) {
  const workspace = await checkWorkspace(url, opening);
  const { saving, rules, rowsOf } = workspace;
  const [schema] = await rowsOf("SELECT current_schema() AS name");
  // On the clock of the test, as the session of the decisions is.
  const reads = openPool(`${url}?options=${encodeURIComponent(`-c search_path=${String(schema?.name)},pg_catalog`)}`);
  onTestFinished(() => reads.end());
  const publishers = new Set(["ann", "ben"]);
  const results: CaseResult[] = [];
  const reviewing: Reviewing = {
    ...{ decide: saving.decide, reads, receiptKey: key, rules },
    mayPublish: (_, actor) => Promise.resolve(publishers.has(actor)),
    checks: workspace.checks(checker()).selections,
    caseResults: () => Promise.resolve(results),
  };

  /** A request with a nonce of its own, from a window that is issued now. */
  async function requestOf(sent: Readonly<Record<string, unknown>>, principal: string) {
    const { rows } = await reads.query("SELECT ms AS now FROM test_clock");
    const { restoreEpoch } = await workspace.seen();
    const window = issueSaveWindow(key, { restoreEpoch, principal, ...(rows[0] as { now: number }) });
    return { requestId: requestIdOf(window, randomUUID()), ...sent };
  }

  const reviewCommand = async (sent: Readonly<Record<string, unknown>> = {}, principal = "ann") =>
    acceptReviewOf(await requestOf({ operation: "publication", caseIds: [], ...sent }, principal), principal);

  /** Save these edits, by someone who saw the whole draft as it is. */
  async function edit(...edits: readonly unknown[]) {
    const inDraft = "AS member JOIN quasit_workspace AS head ON head.draft_snapshot = member.snapshot_id";
    const versions = [
      ...(await rowsOf(`SELECT task_id AS "taskId", version_id AS "versionId" FROM quasit_snapshot_task ${inDraft}`)),
      ...(await rowsOf(`SELECT case_id AS "caseId", version_id AS "versionId" FROM quasit_snapshot_case ${inDraft}`)),
    ];
    return completed(await workspace.save({ edits, versions })).result;
  }

  return {
    ...workspace,
    reviewing,
    edit,
    publishers,
    results,
    reviewCommand,
    open: async (...given: Parameters<typeof reviewCommand>) => openReview(reviewing, await reviewCommand(...given)),
    reviews: () => rowsOf("SELECT * FROM quasit_review WHERE actor <> 'someone' ORDER BY draft_seq"),
    liveId: async () => String((await rowsOf("SELECT live_activation FROM quasit_workspace"))[0]?.live_activation),
  };
}

export type ReviewWorkspace = Awaited<ReturnType<typeof reviewWorkspace>>;

export const createCase = (taskId: string | undefined, name: string) => ({
  ...{ op: "createCase", taskId, name, inputText: "{}", fixtures: [] },
});
