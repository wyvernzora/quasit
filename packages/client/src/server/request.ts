import { serverUrl } from "./url.js";

/**
 * A failure the command prints as it is: one line that quotes nothing the server sent but its status and code, and the
 * message of a `400`, quoted as JSON. A refusal by the server keeps its status and answer, so a command can explain it.
 */
export class ClientError extends Error {
  constructor(
    message: string,
    readonly refusal?: { readonly status: number; readonly answer: unknown },
  ) {
    super(message);
  }
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export interface ServerRequest {
  readonly timeoutMs: number;
  readonly body?: string | undefined;
  readonly expected?: number;
  readonly method?: string;
}

/**
 * Send one request to `path` of the server at `server` and resolve with the JSON of an answer of status `expected`,
 * `200` unless given, waiting `timeoutMs` at most for the whole answer. Without a body it is a `GET`, and with one a
 * `POST` unless `method` names another. A URL that is not `http:` on a loopback host is refused before any request is sent,
 * and a redirect is not followed, so no request leaves the machine. Any other status rejects with its code.
 */
export async function requestServer(server: string, path: string, request: ServerRequest): Promise<unknown> {
  const { timeoutMs, body, expected = 200, method = "POST" } = request;
  const base = serverUrl(server);
  if (!base) {
    throw new ClientError("The server must be an http: URL on localhost or 127.0.0.1, with no user or password");
  }
  let status: number;
  let text: string;
  try {
    // The signal covers the body too, so a server that trickles it forever is cut off as well.
    const signal = AbortSignal.timeout(timeoutMs);
    const sent = body === undefined ? {} : { method, headers: { "content-type": "application/json" }, body };
    const response = await fetch(new URL(path, base), { redirect: "manual", signal, ...sent });
    status = response.status;
    // ponytail: the answer is buffered whole and bounded only by the deadline, not by a byte ceiling.
    text = await response.text();
  } catch {
    throw new ClientError("No complete answer came from " + base.origin);
  }
  const answer = parsed(text);
  if (status !== expected) {
    throw refusalError(status, answer);
  }
  return answer;
}

function answerCode(answer: unknown) {
  // Only a code of the API's own shape is printed, so the line stays one line of the API's words.
  return isObject(answer) && typeof answer.code === "string" && /^[a-z_]{1,64}$/.test(answer.code)
    ? " " + answer.code
    : "";
}

function refusalError(status: number, answer: unknown) {
  const code = answerCode(answer);
  // The one message the API sends is the catalog's refusal of an overlay or of the workspace under it, which names the
  // path at fault. It is quoted as JSON, so it stays one line and its controls are escaped.
  const refusal = { status, answer };
  if (status === 400 && code === " invalid" && isObject(answer) && typeof answer.message === "string") {
    return new ClientError("The server answered 400 invalid: " + JSON.stringify(answer.message), refusal);
  }
  if (status === 403 && code === " overlays_off") {
    return new ClientError(
      "The server answered 403 overlays_off: start it with --overlays to send a checkout's changes",
      refusal,
    );
  }
  return new ClientError(`The server answered ${String(status)}${code}`, refusal);
}
