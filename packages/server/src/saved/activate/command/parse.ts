import { isHeaderValue, isSecretName } from "@quasit/connections";
import type { Json } from "@quasit/core";

import { compileWire, wireSchema } from "../../../request/wire.js";
import { isExact } from "../../commands/parse.js";

import { OperationRefusal } from "./refusal.js";
import type { OperationChange, OperationRequest, SetSecret, SetAutomation } from "./request.js";

const maxBigint = 2n ** 63n - 1n;

const maxSecretValue = 8192;

type SentChange = Exclude<OperationChange, SetSecret> | (SetSecret & { readonly value: string });

interface SentRequest extends Omit<OperationRequest, "changes"> {
  readonly changes: readonly SentChange[];
}

const isOperationRequest = compileWire<SentRequest>(wireSchema("SettingsChangeRequest"));

/** What a change is of, or nothing for one that makes something new. */
function subjectOf(change: OperationChange): string | undefined {
  if ("automationId" in change) {
    return `automation ${change.automationId}`;
  }
  if ("connectionId" in change) {
    return `connection ${change.connectionId}`;
  }
  if ("providerId" in change) {
    return `provider ${change.providerId}`;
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

/** A credential that was pasted in the place of its name would else be told back as what is at fault. */
function checkSecretName(name: string, pointer: string) {
  if (!isSecretName(name)) {
    throw new OperationRefusal("secret_name", pointer);
  }
}

function checkSecret(change: Extract<SentChange, { op: "setSecret" | "deleteSecret" }>, pointer: string) {
  checkSecretName(change.name, pointer + "/name");
  if (change.op === "setSecret" && !(isHeaderValue(change.value) && change.value.length <= maxSecretValue)) {
    throw new OperationRefusal("secret_value", pointer + "/value");
  }
}

function checkInputs({ input = {}, producer }: SetAutomation, pointer: string) {
  const { settings = {} } = producer.kind === "poll" ? producer : {};
  if (!isExact(input) || !isExact(settings)) {
    throw new OperationRefusal("inexact_number", pointer);
  }
}

function checkChange(change: SentChange, pointer: string) {
  if (change.op === "setSecret" || change.op === "deleteSecret") {
    checkSecret(change, pointer);
  } else if (change.op === "setAutomation") {
    checkInputs(change, pointer);
  } else if ((change.op === "setConnection" || change.op === "setProvider") && change.auth) {
    checkSecretName(change.auth.secret, pointer + "/auth/secret");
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
