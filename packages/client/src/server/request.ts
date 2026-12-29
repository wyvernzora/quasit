import type { Failure, Sender } from "@quasit/api";

import { serverUrl } from "./url.js";

/**
 * A failure the command prints as it is: one line that quotes nothing the server sent but its status and code, and the
 * message of a `400`, quoted as JSON. A refusal by the server keeps its status and answer, so a command can explain it.
 */
export class ClientError extends Error {
  constructor(
    message: string,
    readonly refusal?: { readonly status: number; readonly answer: Failure | undefined },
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

export interface SendRules {
  readonly timeoutMs: number;
  readonly expected?: number;
}

/**
 * What sends an operation's request to the server at `server` and resolves with the JSON of an answer of status
 * `expected`, `200` unless given, waiting `timeoutMs` at most for the whole answer. A URL that is not `http:` on a
 * loopback host is refused before any request is sent, and a redirect is not followed, so no request leaves the machine.
 * Any other status rejects with its code, and so does an answer that is no JSON object, which every operation gives.
 */
export function serverSender(server: string, { timeoutMs, expected = 200 }: SendRules): Sender {
  return async (path, request) => {
    const base = serverUrl(server);
    if (!base) {
      throw new ClientError("The server must be an http: URL on localhost or 127.0.0.1, with no user or password");
    }
    const { status, answer } = await exchange(new URL(path, base), request, timeoutMs);
    if (status !== expected) {
      throw refusalError(status, answer);
    }
    if (!isObject(answer)) {
      throw new ClientError("The server's answer is not a JSON object");
    }
    return answer;
  };
}

async function exchange(url: URL, request: RequestInit, timeoutMs: number) {
  try {
    // The signal covers the body too, so a server that trickles it forever is cut off as well.
    const signal = AbortSignal.timeout(timeoutMs);
    const response = await fetch(url, { ...request, redirect: "manual", signal });
    // ponytail: the answer is buffered whole and bounded only by the deadline, not by a byte ceiling.
    return { status: response.status, answer: parsed(await response.text()) };
  } catch {
    throw new ClientError("No complete answer came from " + url.origin);
  }
}

/** The body of a refusal, or undefined for one that is not the API's: its code is printed and must have its shape. */
function failureOf(answer: unknown) {
  return isObject(answer) && typeof answer.code === "string" && /^[a-z_]{1,64}$/.test(answer.code)
    ? (answer as unknown as Failure)
    : undefined;
}

function refusalError(status: number, answer: unknown) {
  const failure = failureOf(answer);
  const code = failure?.code;
  // The one message the API sends is the catalog's refusal of an overlay or of the workspace under it, which names the
  // path at fault. It is quoted as JSON, so it stays one line and its controls are escaped.
  const refusal = { status, answer: failure };
  if (status === 400 && code === "invalid" && failure?.message !== undefined) {
    return new ClientError("The server answered 400 invalid: " + JSON.stringify(failure.message), refusal);
  }
  if (status === 403 && code === "overlays_off") {
    return new ClientError(
      "The server answered 403 overlays_off: start it with --overlays to send a checkout's changes",
      refusal,
    );
  }
  return new ClientError(`The server answered ${String(status)}${code === undefined ? "" : " " + code}`, refusal);
}
