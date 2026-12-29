import * as api from "@quasit/api";

import { ClientError, isObject, serverSender } from "../server/request.js";

function isTool(value: unknown) {
  if (!isObject(value)) {
    return false;
  }
  const { name, kind, driver, description, input, output, schemaTier, readOnly } = value;
  return (
    [name, driver, description].every(field => typeof field === "string") &&
    ["task", "host", "connection"].includes(kind as string) &&
    isObject(input) &&
    isObject(output) &&
    (schemaTier === undefined || schemaTier === "foreign") &&
    (readOnly === undefined || readOnly === true)
  );
}

export const isNames = (value: unknown) => Array.isArray(value) && value.every(name => typeof name === "string");

function isList(value: unknown): value is api.ListContracts200 {
  if (!isObject(value)) {
    return false;
  }
  const { tools, unreachable, unusable, commit } = value;
  return (
    Array.isArray(tools) &&
    tools.every(isTool) &&
    isNames(unreachable) &&
    isNames(unusable) &&
    (commit === undefined || typeof commit === "string")
  );
}

/** Ask the server at `server` for everything its workspace can call, waiting `timeoutMs` at most for the whole answer. */
export async function listContracts(server: string, timeoutMs = 30_000): Promise<api.ListContracts200> {
  const body: unknown = await api.listContracts({ via: serverSender(server, { timeoutMs }) });
  if (!isList(body)) {
    throw new ClientError("The server's answer is not a list of contracts");
  }
  return body;
}
