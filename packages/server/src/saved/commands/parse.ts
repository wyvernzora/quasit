import { taskName } from "@quasit/catalog";
import type { Json } from "@quasit/core";

import { compileWire, wireSchema } from "../../request/wire.js";

import type { Edit, EditCase, EditTask, Original, SaveRequest, ToolEdit } from "./request.js";
import { SaveRefusal } from "./refusal.js";

/** What a schema cannot say is not checked, a missing `confirm` included. */
const isSaveRequest = compileWire<SaveRequest>(wireSchema("SaveRequest"));

const maxBigint = 2n ** 63n - 1n;

type MemberKey = `${"task" | "case"} ${string}`;

export const memberKey = (member: { readonly taskId: string } | { readonly caseId: string }): MemberKey =>
  "caseId" in member ? `case ${member.caseId}` : `task ${member.taskId}`;

/** The schema has refused any other field than those of a member. */
const givenFields = (edit: EditTask | EditCase) =>
  Object.keys(edit).filter(field => !["op", "taskId", "caseId"].includes(field));

const removedCases = (edit: Extract<Edit, { cases: unknown }>) =>
  edit.op === "deleteTask" || edit.liveVersionId === null ? edit.cases : [];

/** What of a member an edit decides. Only a replacement can be made twice, and `all` leaves nothing to another edit. */
type Claim = readonly [member: MemberKey, part: string];

function claimsOf(edit: Edit): Claim[] {
  if (edit.op === "createTask" || edit.op === "createCase" || edit.op === "discardDraft") {
    return [];
  }
  const member = memberKey(edit);
  if (edit.op === "editTask" || edit.op === "editCase") {
    return givenFields(edit).map(field => [member, field]);
  }
  if ("cases" in edit) {
    return [member, ...removedCases(edit).map(memberKey)].map(claimed => [claimed, "all"]);
  }
  return [[member, edit.op === "deleteCase" || edit.op === "discardCase" ? "all" : edit.op]];
}

function areContradictory(parts: readonly string[]) {
  const single = parts.filter(part => part !== "replace");
  const isReplaced = single.length < parts.length;
  return (
    new Set(single).size < single.length ||
    (parts.length > 1 && parts.includes("all")) ||
    (isReplaced && parts.includes("source"))
  );
}

function refuseContradictory(edits: readonly Edit[]) {
  const parts = new Map<MemberKey, string[]>();
  edits.forEach((edit, index) => {
    if (edit.op === "discardDraft" && edits.length > 1) {
      throw new SaveRefusal("contradictory", `/edits/${String(index)}`);
    }
    for (const [member, part] of claimsOf(edit)) {
      const claimed = [...(parts.get(member) ?? []), part];
      parts.set(member, claimed);
      if (areContradictory(claimed)) {
        throw new SaveRefusal("contradictory", `/edits/${String(index)}`);
      }
    }
  });
}

function refuseRepeated(values: readonly string[], pointer: string) {
  if (new Set(values).size < values.length) {
    throw new SaveRefusal("duplicate", pointer);
  }
}

const keysOf = (originals: readonly Original[]) => originals.map(memberKey);

/** A discarded member may be unlisted, which says that the draft does not have it. */
function refuseUnlisted(edit: Edit, { versions, reads }: SaveRequest, pointer: string) {
  const listed = keysOf(versions);
  const [edited] = edit.op.startsWith("discard") ? [] : claimsOf(edit);
  if (edited && !listed.includes(edited[0])) {
    throw new SaveRefusal("unlisted", pointer);
  }
  if ((edit.op === "createCase" || edit.op === "moveCase") && edit.taskId !== undefined) {
    const owner = memberKey({ taskId: edit.taskId });
    if (![...listed, ...keysOf(reads)].includes(owner)) {
      throw new SaveRefusal("unlisted", pointer + "/taskId");
    }
  }
}

function refuseTaskName(edit: Edit, pointer: string) {
  if (edit.op !== "createTask" && edit.op !== "renameTask") {
    return;
  }
  try {
    taskName(edit.name, "/name");
  } catch {
    throw new SaveRefusal("malformed", pointer + "/name");
  }
}

/** Recursive, which the limit on a body's depth makes safe. */
export function isExact(value: Json): boolean {
  if (typeof value === "number") {
    return !Number.isInteger(value) || Number.isSafeInteger(value);
  }
  return typeof value !== "object" || value === null || Object.values(value).every(isExact);
}

function refuseInexact(tools: readonly ToolEdit[], pointer: string) {
  for (const [index, tool] of tools.entries()) {
    if (!isExact(tool.with ?? null)) {
      throw new SaveRefusal("inexact_number", `${pointer}/${String(index)}/with`);
    }
    if (tool.expected && !(isExact(tool.expected.input) && isExact(tool.expected.output))) {
      throw new SaveRefusal("inexact_number", `${pointer}/${String(index)}/expected`);
    }
  }
}

function checkTools(tools: readonly ToolEdit[], pointer: string) {
  refuseRepeated(
    tools.map(({ alias }) => alias),
    pointer,
  );
  refuseInexact(tools, pointer);
}

function checkEdit(edit: Edit, request: SaveRequest, pointer: string) {
  if ("confirm" in edit ? !edit.confirm : /^(delete|discard)/.test(edit.op)) {
    throw new SaveRefusal("unconfirmed", pointer);
  }
  refuseTaskName(edit, pointer);
  refuseUnlisted(edit, request, pointer);
  if ("tools" in edit) {
    checkTools(edit.tools ?? [], pointer + "/tools");
  }
  if ("cases" in edit) {
    refuseRepeated(keysOf(edit.cases), pointer + "/cases");
  }
}

/** The request in a body, once nothing but the state of the draft can keep it from being carried out. */
export function parseSaveRequest(body: Json): SaveRequest {
  const value: unknown = body;
  if (!isSaveRequest(value)) {
    // The path has no name of the client's choice, since what holds such names is not looked into.
    throw new SaveRefusal("malformed", isSaveRequest.errors?.[0]?.instancePath);
  }
  for (const field of ["restoreEpoch", "draftSeq", "codeSeq"] as const) {
    if (BigInt(value[field]) > maxBigint) {
      throw new SaveRefusal("malformed", "/" + field);
    }
  }
  refuseRepeated(keysOf([...value.versions, ...value.reads]), "/versions");
  refuseRepeated(value.absentNames, "/absentNames");
  value.edits.forEach((edit, index) => {
    checkEdit(edit, value, `/edits/${String(index)}`);
  });
  refuseContradictory(value.edits);
  return value;
}
