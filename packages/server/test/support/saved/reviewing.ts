import { randomUUID } from "node:crypto";

import { onTestFinished } from "vitest";

import { issueSaveWindow } from "../../../src/saved/commands/accept.js";
import { encodeSettings } from "../../../src/saved/activate/settings/form.js";
import type { CheckResult } from "../../../src/saved/check/result.js";
import type { CheckSubject } from "../../../src/saved/check/subject.js";
import { BodyReader } from "../../../src/saved/input/reader.js";
import { preparationAbis } from "../../../src/saved/prepare/product.js";
import { acceptPublication, type PublicationCommand } from "../../../src/saved/publish/command.js";
import { type ReadBasis, readBasis, selectReviewed } from "../../../src/saved/publish/select.js";
import { acceptReview } from "../../../src/saved/review/command.js";
import { examineReview } from "../../../src/saved/review/examine.js";
import { openReview } from "../../../src/saved/review/open.js";
import type { OpenedReview, OpeningOutcome } from "../../../src/saved/review/opened.js";
import type { CaseResult, Reviewing } from "../../../src/saved/review/reviewing.js";
import { requestIdOf } from "../../../src/store/saved/receipts/request-id.js";
import type { decisions } from "../durable/decisions.js";
import { completed } from "../durable/saves.js";
import { openPool } from "../store/database.js";

import { producer } from "./body-streams.js";
import { checker, checkWorkspace, reportOn, staying } from "./checks.js";
import { settingsOf } from "./operating.js";
import { key } from "./saving.js";
import { unasked } from "./subjects.js";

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

export interface GivenExamination {
  readonly actor?: string;
  readonly check?: (subject: CheckSubject) => Promise<CheckResult>;
}

/** Have this server prepare tasks otherwise, until the test ends, so that what it prepared before is of no use to it. */
export function prepareOtherwise(typescript = "another") {
  const abis = { ...preparationAbis };
  onTestFinished(() => void Object.assign(preparationAbis, abis));
  Object.assign(preparationAbis, { typescript });
}

/** A check that finds nothing wrong, but could not ask for the tool that each of these tasks calls. */
export const unable =
  (...taskIds: string[]) =>
  (subject: CheckSubject): Promise<CheckResult> => {
    const report = reportOn(subject);
    const tasks = report.tasks.map(task => (taskIds.includes(task.taskId) ? { ...task, unresolved: [unasked] } : task));
    return Promise.resolve({ state: "checked", attemptId: subject.attemptId, report: { ...report, tasks } });
  };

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
  const reviewing = {
    ...{ decide: saving.decide, reads, receiptKey: key, rules },
    mayPublish: (_, actor) => Promise.resolve(publishers.has(actor)),
    checks: workspace.checks(checker()).selections,
    caseResults: () => Promise.resolve(results),
  } satisfies Reviewing;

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

  /** Examine a review by a check that answers with `check`, which finds nothing wrong unless it is given. */
  async function examine(reviewId: string, { actor = "ann", check = checker() }: GivenExamination = {}) {
    const checks = workspace.checks(check).selections;
    return examineReview({ ...reviewing, checks }, { reviewId, actor }, staying());
  }

  const open = async (...given: Parameters<typeof reviewCommand>) =>
    openReview(reviewing, await reviewCommand(...given));

  /** Open a review and examine it, which has to finish it. */
  async function finished(sent?: Readonly<Record<string, unknown>>, given?: GivenExamination) {
    const examination = await examine(opened(await open(sent)).reviewId, given);
    if (examination.state !== "finished") {
      throw new Error("Not finished: " + examination.state);
    }
    return examination.view;
  }

  const publicationCommand = async (sent: Readonly<Record<string, unknown>>, principal = "ann") =>
    acceptPublicationOf(await requestOf({ operation: "publication", message: "", ...sent }, principal), principal);

  /** What a command that publishes would make live, or why it would not. */
  async function select(command: PublicationCommand, given?: ReadBasis) {
    const read = given ?? (await readBasis(reviewing, command));
    return reviewing.decide(({ db }) => selectReviewed(db, reviewing, command, read));
  }

  /** Write these settings in the place of those that are live, without an activation of their own. */
  async function setSettings(given: Parameters<typeof settingsOf>[0]) {
    const { bytes, digest } = encodeSettings(settingsOf(given));
    const { id } = workspace.context().settings;
    await reads.query("UPDATE quasit_settings_version SET policy = $2, digest = $3 WHERE id = $1", [id, bytes, digest]);
    workspace.setContext({ settings: { id, digest } });
  }

  return {
    ...workspace,
    reviewing,
    setSettings,
    open,
    finished,
    publicationCommand,
    select,
    edit,
    examine,
    publishers,
    results,
    reviewCommand,
    reviews: () => rowsOf("SELECT * FROM quasit_review WHERE actor <> 'someone' ORDER BY draft_seq"),
    liveId: async () => String((await rowsOf("SELECT live_activation FROM quasit_workspace"))[0]?.live_activation),
  };
}

export type ReviewWorkspace = Awaited<ReturnType<typeof reviewWorkspace>>;

export const createCase = (taskId: string | undefined, name: string) => ({
  ...{ op: "createCase", taskId, name, inputText: "{}", fixtures: [] },
});
