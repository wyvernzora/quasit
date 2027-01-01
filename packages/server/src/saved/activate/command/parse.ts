import { isHeaderValue, isSecretName } from "@quasit/connections";
import type { Json } from "@quasit/core";

import { isExact } from "../../commands/parse.js";

import { OperationRefusal } from "./refusal.js";
import type { OperationChange, OperationRequest, SetWorkflow } from "./request.js";
import { isOperationRequest, type SentRequest } from "./schema.js";

const maxBigint = 2n ** 63n - 1n;

const maxSecretValue = 8192;

type SentChange = SentRequest["changes"][number];

/** What a change is of, or nothing for one that makes something new. */
function subjectOf(change: OperationChange): string | undefined {
  if ("workflowId" in change) {
    return `workflow ${change.workflowId}`;
  }
  if ("connectionId" in change) {
    return `connection ${change.connectionId}`;
  }
  if (change.op === "setSecret" || change.op === "deleteSecret") {
    return `secret ${change.name}`;
  }
  return change.op === "setServer" ? "server" : undefined;
}

function refuseRepeated(changes: readonly OperationChange[]) {
  const seen = new Set<string>();
  changes.forEach((change, index) => {
    const subject = subjectOf(change);
    if (subject !== undefined && seen.has(subject)) {
      throw new OperationRefusal("duplicate", `/changes/${String(index)}`);
    }
    seen.add(subject ?? "");
  });
}

function checkSecret(change: Extract<SentChange, { op: "setSecret" | "deleteSecret" }>, pointer: string) {
  if (!isSecretName(change.name)) {
    throw new OperationRefusal("secret_name", pointer + "/name");
  }
  if (change.op === "setSecret" && !(isHeaderValue(change.value) && change.value.length <= maxSecretValue)) {
    throw new OperationRefusal("secret_value", pointer + "/value");
  }
}

function checkInputs({ input = {}, producer }: SetWorkflow, pointer: string) {
  const { settings = {} } = producer.kind === "poll" ? producer : {};
  if (!isExact(input) || !isExact(settings)) {
    throw new OperationRefusal("inexact_number", pointer);
  }
}

function checkChange(change: SentChange, pointer: string) {
  if (change.op === "setSecret" || change.op === "deleteSecret") {
    checkSecret(change, pointer);
  } else if (change.op === "setWorkflow") {
    checkInputs(change, pointer);
  }
}

/** A request, and the values of its secrets by name, which are in nothing else that is kept of it. */
export interface ParsedOperation {
  readonly request: OperationRequest;
  readonly secrets: ReadonlyMap<string, string>;
}

function withoutValue(change: SentChange): OperationChange {
  if (change.op !== "setSecret") {
    return change;
  }
  const { op, name, account } = change;
  return { op, name, account };
}

/** The request in a body, once nothing but what is live can keep it from being carried out. */
export function parseOperation(body: Json): ParsedOperation {
  const value: unknown = body;
  if (!isOperationRequest(value)) {
    throw new OperationRefusal("malformed", isOperationRequest.errors?.[0]?.instancePath);
  }
  for (const field of ["restoreEpoch", "ownerGeneration"] as const) {
    if (BigInt(value[field]) > maxBigint) {
      throw new OperationRefusal("malformed", "/" + field);
    }
  }
  value.changes.forEach((change, index) => {
    checkChange(change, `/changes/${String(index)}`);
  });
  refuseRepeated(value.changes);
  const secrets = value.changes.flatMap(change => (change.op === "setSecret" ? [[change.name, change.value]] : []));
  return {
    request: { ...value, changes: value.changes.map(withoutValue) },
    secrets: new Map(secrets as [string, string][]),
  };
}
