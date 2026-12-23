import { serverUrl } from "./server-url.js";

/** One callable as `GET /contracts` lists it. */
export interface ListedTool {
  readonly name: string;
  readonly kind: "task" | "host" | "connection";
  readonly driver: string;
  readonly description: string;
  readonly input: Record<string, unknown>;
  readonly output: Record<string, unknown>;
  readonly schemaTier?: "foreign";
}

/** The answer of `GET /contracts`. */
export interface ContractList {
  readonly tools: readonly ListedTool[];
  readonly unreachable: readonly string[];
  readonly unusable: readonly string[];
  readonly commit?: string;
}

/** A failure the command prints as it is: one line that quotes nothing the server sent but its status and code. */
export class ClientError extends Error {}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isTool(value: unknown) {
  if (!isObject(value)) return false;
  const { name, kind, driver, description, input, output, schemaTier } = value;
  return (
    [name, driver, description].every(field => typeof field === "string") &&
    ["task", "host", "connection"].includes(kind as string) &&
    isObject(input) &&
    isObject(output) &&
    (schemaTier === undefined || schemaTier === "foreign")
  );
}

const isNames = (value: unknown) => Array.isArray(value) && value.every(name => typeof name === "string");

function isList(value: unknown): value is ContractList {
  if (!isObject(value)) return false;
  const { tools, unreachable, unusable, commit } = value;
  return (
    Array.isArray(tools) &&
    tools.every(isTool) &&
    isNames(unreachable) &&
    isNames(unusable) &&
    (commit === undefined || typeof commit === "string")
  );
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Ask the server at `server` for everything its workspace can call, waiting `timeoutMs` at most for the whole answer. A
 * URL that is not `http:` on a loopback host is refused before any request is sent, and a redirect is not followed, so
 * no request leaves the machine.
 */
export async function listContracts(server: string, timeoutMs = 30_000): Promise<ContractList> {
  const base = serverUrl(server);
  if (!base)
    throw new ClientError("The server must be an http: URL on localhost or 127.0.0.1, with no user or password");
  let status: number;
  let text: string;
  try {
    // The signal covers the body too, so a server that trickles it forever is cut off as well.
    const signal = AbortSignal.timeout(timeoutMs);
    const response = await fetch(new URL("/contracts", base), { redirect: "manual", signal });
    status = response.status;
    // ponytail: the answer is buffered whole and bounded only by the deadline, not by a byte ceiling.
    text = await response.text();
  } catch {
    throw new ClientError("No complete answer came from " + base.origin);
  }
  const body = parsed(text);
  if (status !== 200) {
    // Only a code of the API's own shape is printed, so the line stays one line of the API's words.
    const code =
      isObject(body) && typeof body.code === "string" && /^[a-z_]{1,64}$/.test(body.code) ? " " + body.code : "";
    throw new ClientError(`The server answered ${String(status)}${code}`);
  }
  if (!isList(body)) throw new ClientError("The server's answer is not a list of contracts");
  return body;
}
