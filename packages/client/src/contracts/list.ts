import { ClientError, isObject, requestServer } from "../server/request.js";

/** One callable as `GET /contracts` lists it. */
export interface ListedTool {
  readonly name: string;
  readonly kind: "task" | "host" | "connection";
  readonly driver: string;
  readonly description: string;
  readonly input: Record<string, unknown>;
  readonly output: Record<string, unknown>;
  readonly schemaTier?: "foreign";
  /** Only for a tool that declared it only reads. The tool's own claim, which nothing enforces. */
  readonly readOnly?: true;
}

/** The answer of `GET /contracts`. */
export interface ContractList {
  readonly tools: readonly ListedTool[];
  readonly unreachable: readonly string[];
  readonly unusable: readonly string[];
  readonly commit?: string;
}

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

function isList(value: unknown): value is ContractList {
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
export async function listContracts(server: string, timeoutMs = 30_000): Promise<ContractList> {
  const body = await requestServer(server, "/contracts", { timeoutMs });
  if (!isList(body)) {
    throw new ClientError("The server's answer is not a list of contracts");
  }
  return body;
}
