import type { SavedCheckReport, SavedFailure } from "@quasit/api/internal";

import { ApiError } from "../../api/client.js";
import { fieldName } from "../../cases/texts.js";
import { faultText } from "../../draft/findings.js";
import { failureText } from "../../review/refusals.js";
import type { Linked } from "../../tasks/saved.js";

type Obstacle = NonNullable<SavedFailure["refusals"]>[number];

/** What stands in the way of a test, by the codes of the API. */
const reasons: ReadonlyMap<string, string> = new Map([
  ["unknown_task", "there is no such task"],
  ["unprepared_task", "the server cannot run the code of the task"],
  ["broken_link", "the task calls something that is not there"],
  ["ambiguous_name", "two things that tasks can call have one name"],
  ["input_refused", "the task does not take this input"],
  ["unrecordable", "the input or an answer is too large or too deep"],
  ["grants_refused", "the settings let no run ask a model that much"],
  ["not_granted", "the task calls a built-in tool without the namespace that it has to pin"],
  ["unknown_connection", "there is no such connection"],
  ["unknown_account", "the settings do not say whose account the connection uses"],
  ["missing_secret", "the secret of the connection has no value"],
  ["no_grant", "the connection does not let tasks call the tool"],
  ["no_authority", "the access to the tool was taken away"],
  ["no_private_state", "no test can act on storage of its own here, so mock the tool"],
  ["not_reached", "the test does not lead there"],
]);

/** Those after which the test is checked again. */
const outdated = new Set(["unknown_check", "other_test", "outdated_check", "not_checked"]);

const obstaclesOf = (error: unknown) =>
  ((error instanceof ApiError ? error.details.refusals : undefined) as readonly Obstacle[] | undefined) ?? [];

/** Whether the draft, the settings or the check are not any more what the test was checked with. */
export const isOutdated = (error: unknown) =>
  (error instanceof ApiError && error.details.reason === "stale") ||
  obstaclesOf(error).some(({ code }) => outdated.has(code));

function obstacleText({ code, kind, id, tool }: Obstacle, { tasks, connections }: Linked) {
  const connection = connections?.find(({ connectionId }) => connectionId === id)?.name;
  const name = kind === "task" ? tasks.get(id)?.name : connection;
  const about = name === undefined ? "" : ` (${tool === undefined ? name : name + "/" + tool})`;
  return (reasons.get(code) ?? code) + about;
}

const inexactText =
  "a whole number further from 0 than 9007199254740991 is not kept exactly. Write it as text, in quotes";

const isInexact = (error: unknown) => error instanceof ApiError && error.details.reason === "inexact_number";

/** Why the server did not check or start a test. */
export const refusalText = (error: unknown, linked: Linked) =>
  "Nothing was started: " +
  (obstaclesOf(error)
    .map(obstacle => obstacleText(obstacle, linked))
    .join("; ") || (isInexact(error) ? inexactText : failureText(error))) +
  ".";

/** Why the check of a test does not let it start. What it finds in the task is told at Problems. */
export function foundText({ tasks, cases }: SavedCheckReport, taskId: string, linked: Linked) {
  const broken = tasks.filter(task => task.findings.length > 0).map(task => task.taskId);
  const others = broken.filter(id => id !== taskId).map(id => linked.tasks.get(id)?.name ?? id);
  const inCase = cases.flatMap(({ findings }) => findings);
  return [
    "Nothing was started, since the check does not let this test pass.",
    ...inCase.map(finding => fieldName(finding.field, finding.fixture) + ": " + faultText(finding) + "."),
    ...(broken.length > 0 || inCase.length === 0 ? ["See Problems."] : []),
    ...(others.length > 0 ? ["These have errors too: " + others.join(", ") + "."] : []),
  ].join(" ");
}
