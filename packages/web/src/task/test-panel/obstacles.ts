import type { SavedCheckReport } from "@quasit/api/internal";

import { ApiError } from "../../api/client.js";
import { failureText } from "../../review/refusals.js";
import type { Linked } from "../../tasks/saved.js";

import { type Obstacle, obstaclesOf } from "./refused.js";

/** What stands in the way of a test, by the codes of the API. */
const reasons: ReadonlyMap<string, string> = new Map([
  ["unknown_task", "there is no such task"],
  ["unprepared_task", "the server cannot run the code of the task"],
  ["broken_link", "the task calls something that is not there"],
  ["input_refused", "the task does not take this input"],
  ["schema_mismatch", "this is not an answer that the call gives"],
  ["broken_target", "an answer is for a call that is not there"],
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

/** Whether the draft, the settings or the check are not any more what the test was checked with. */
export const isOutdated = (error: unknown) =>
  (error instanceof ApiError && error.details.reason === "stale") ||
  obstaclesOf(error).some(({ code }) => outdated.has(code));

/** The name that what stands in the way has now, or nothing where nobody knows it. */
function nameOf({ kind, id, tool }: Obstacle, { tasks, connections, builtins }: Linked) {
  if (kind === "task") {
    return tasks.get(id)?.name;
  }
  if (kind === "builtin") {
    return builtins?.find(builtin => builtin.id === id)?.name;
  }
  const connection = connections?.find(({ connectionId }) => connectionId === id)?.name;
  return connection === undefined || tool === undefined ? connection : connection + "/" + tool;
}

function obstacleText(obstacle: Obstacle, linked: Linked) {
  const name = nameOf(obstacle, linked);
  return (reasons.get(obstacle.code) ?? obstacle.code) + (name === undefined ? "" : ` (${name})`);
}

const inexactText =
  "a whole number further from 0 than 9007199254740991 is not kept exactly. Write it as text, in quotes";

const isInexact = (error: unknown) => error instanceof ApiError && error.details.reason === "inexact_number";

/** Why the server did not check or start a test. What is wrong with a typed value is told where that was typed. */
export function refusalText(error: unknown, linked: Linked) {
  const obstacles = obstaclesOf(error);
  const others = obstacles.filter(({ message }) => message === undefined);
  const misfit = others.length < obstacles.length ? ["some of what was typed does not fit, as is said above"] : [];
  const why = isInexact(error) ? [inexactText] : [...misfit, ...others.map(each => obstacleText(each, linked))];
  return "Nothing was started: " + (why.length > 0 ? why.join("; ") + "." : failureText(error));
}

/** Why the check of a test does not let it start. What it finds in the task is told at Problems. */
export function foundText({ tasks }: SavedCheckReport, taskId: string, linked: Linked) {
  const broken = tasks.filter(task => task.findings.length > 0).map(task => task.taskId);
  const others = broken.filter(id => id !== taskId).map(id => linked.tasks.get(id)?.name ?? id);
  return [
    "Nothing was started, since the check does not let this test pass. See Problems.",
    ...(others.length > 0 ? ["These have errors too: " + others.join(", ") + "."] : []),
  ].join(" ");
}
