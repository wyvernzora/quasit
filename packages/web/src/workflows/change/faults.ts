import type { Rejection } from "@quasit/api/internal";

import { ApiError, describe } from "../../api/client.js";
import { live } from "../../saved/members.js";
import { settings } from "../../saved/settings.js";

/** What each code of the server says. `{}` stands for the name of what is at fault, `{tool}` for the tool of it. */
const sentences: Readonly<Record<string, string>> = {
  workflow_name: "A name has 1 to 100 characters, and no space at either end.",
  workflow_folder: "It cannot be filed in its folder.",
  workflow_name_taken: "Another workflow has this name.",
  connection_name_taken: "Another connection has this name.",
  connection_refused: "{} has a name, a URL or a header that is not valid.",
  account_contradicted: "Another connection with this secret names another account.",
  account_mismatch: "Another connection with this secret names another account.",
  secret_required: "Type the secret again: it was not given for this account.",
  unknown_secret: "The secret is not there any more.",
  unused_secret: "No connection uses the secret that was typed.",
  unknown_workflow: "It is not there any more.",
  unknown_task: "There is no such published task.",
  unprepared_task: "{} cannot be run yet.",
  broken_link: "{} calls something that is not there.",
  ambiguous_name: "Two things that tasks can call have one name.",
  unknown_connection: "The connection is not there any more.",
  unknown_account: "It is not known whose account {} uses.",
  missing_secret: "The secret of {} is not set.",
  secret_missing: "The secret of {} is not set.",
  secret_unreadable: "The secret of {} cannot be read.",
  secrets_off: "The secret store is off.",
  no_grant: "Tasks may not call {tool} of {}.",
  input_without_items: "The input of this task has no items, so no workflow can start it.",
  input_holds_items: "Leave out items, which the workflow’s start gives.",
  input_refused: "The task does not take this input.",
  input_incomplete: "Something that the task requires is left out.",
  schedule_invalid: "The expression or the time zone is not valid, or never comes due.",
  source_without_items: "The output of this task has no list of items.",
  invalid_task: "The check found something wrong with {}.",
  blocked_task: "{} calls a task that cannot be used.",
  invalid_workspace: "The check found something wrong with the workspace as a whole.",
  notices_refused: "{} does not take the notice of a failure.",
  notice_mismatch: "{} does not take this notice of a failure.",
  unrecordable: "What {} is given is too large, or nested too deeply.",
  grants_refused: "{} is granted more of a model than a run may use.",
  unverified_task: "Not all of {} could be checked.",
  settings_too_large: "The settings would be too large.",
  unauthorized: "You may not change the settings.",
  not_a_restriction: "This would allow something that was not allowed before.",
  nothing_changed: "Nothing is changed.",
  not_checked: "{} waits for the server to check it again.",
  not_granted: "{} calls a built-in tool without its namespace.",
  no_authority: "The access to {tool} of {} was taken away.",
  secret_value: "A value has 1 to 8192 visible ASCII characters, and spaces only between them.",
  secret_name: "A connection with a secret needs a name of at most 64 characters.",
  inexact_number: "An integer is too large to be kept exactly. Write it as a text.",
  malformed: "This is not valid.",
  stale: "The settings changed again before this was done. Try again.",
  too_large: "This is too large for the server to take.",
  too_deep: "This is nested too deep for the server to take.",
  too_many_values: "This has too many values for the server to take.",
  reused: "The server took this for an earlier request. Try again.",
  installation: "The server has another installation by now. Look at what it has, then try again.",
  restore_epoch: "The server was restored from a backup meanwhile. Look at what it has, then try again.",
  polled: "Only its source starts it.",
  workflow_busy: "It is still running. Try again when its run has ended.",
};

/** One reason why a command was refused, in words and with what it is about. */
export interface Fault extends Partial<Omit<Rejection, "code">> {
  readonly code: string;
  /** The part of the request at fault, where the server could not read it. */
  readonly pointer?: string;
  readonly text: string;
}

/** One reason in words, about what has this `name`, and the `tool` of it. */
export const sentence = (code: string, name = "It", tool = "a tool") =>
  (sentences[code] ?? "The server refused this: " + code).replace("{tool}", tool).replace("{}", name);

/** One reason in words. `nameOf` tells what an ID is called, if the sentence is to name it. */
export const reasonText = (
  { code, id, tool }: Pick<Rejection, "code" | "id" | "tool">,
  nameOf: (id: string) => string | undefined,
) => sentence(code, id === undefined ? undefined : nameOf(id), tool);

/** What a live task, a workflow or a connection is called, by its ID. */
export function liveName(id: string) {
  const { workflows = [], connections = [] } = settings.snapshot().value ?? {};
  const named = live.snapshot().value?.tasks.get(id) ?? workflows.find(({ workflowId }) => workflowId === id);
  return (named ?? connections.find(({ connectionId }) => connectionId === id))?.name;
}

/** Why a command was refused, a reason each, and before it the workflow that it would break, if that is another one. */
export function faultsOf(error: unknown, nameOf = liveName): readonly Fault[] {
  if (!(error instanceof ApiError)) {
    return [{ code: "", text: describe(error) }];
  }
  const { rejections, refusals, reason, pointer } = error.details as Partial<
    Record<"rejections" | "refusals", readonly Rejection[]> & Record<"reason" | "pointer", string>
  >;
  const found = rejections ?? refusals;
  if (found) {
    return found.map(one => {
      const broken = one.workflowId == null ? undefined : nameOf(one.workflowId);
      const text = reasonText(one, nameOf);
      return { ...one, text: (broken === undefined ? "" : broken + ": ") + text };
    });
  }
  const text = reason === undefined ? describe(error) : sentence(reason);
  return [{ code: reason ?? error.code, ...(pointer !== undefined && { pointer }), text }];
}

/** Why a command for this workflow was refused, in one line. */
export const reasonsOf = (error: unknown, workflowId: string) =>
  faultsOf(error, id => (id === workflowId ? undefined : liveName(id)))
    .map(({ text }) => text)
    .join(" ");

/** The faults at the field that each is of, and the others in one line. */
export function placed(faults: readonly Fault[], fieldOf: (fault: Fault) => string | undefined) {
  const errors: Record<string, string> = {};
  const others: string[] = [];
  for (const fault of faults) {
    const field = fieldOf(fault);
    if (field === undefined) {
      others.push(fault.text);
    } else {
      errors[field] = [errors[field], fault.text].filter(Boolean).join(" ");
    }
  }
  return { errors, ...(others.length > 0 && { refused: others.join(" ") }) };
}
