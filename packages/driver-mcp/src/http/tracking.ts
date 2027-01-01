import { isJsonContentType } from "@modelcontextprotocol/client";

import { responseBody } from "./response.js";

interface TrackedRequest extends ReturnType<typeof trackRequest> {
  /** Tells the host that the request has its answer. */
  readonly answered: () => void;
}

/** `onRelease` is called once, when the request has ended in any way. */
export function trackRequest(
  tracked: Map<unknown, () => void>,
  id: unknown,
  given: AbortSignal | null | undefined,
  onRelease: () => void,
) {
  const local = new AbortController();
  let end = () => {
    local.abort();
  };
  const release = () => {
    if (tracked.get(id) === end) {
      tracked.delete(id);
      onRelease();
    }
  };
  tracked.set(id, end);
  const endWith = (finish: () => void) => {
    if (tracked.get(id) === end) {
      end = finish;
      tracked.set(id, end);
    }
  };
  const signal = given ? AbortSignal.any([given, local.signal]) : local.signal;
  return { id, signal, release, endWith };
}

export function trackedResponse(response: Response, request: TrackedRequest, answeredAsJson: Set<unknown>) {
  if (response.status === 202) {
    request.release();
    response.body?.cancel().catch(() => undefined);
    throw new Error("Request answered with 202, which carries no result");
  }
  if (!response.body) {
    request.release();
    return response;
  }
  const isJson = isJsonContentType(response.headers.get("content-type") ?? "");
  if (isJson) {
    answeredAsJson.add(request.id);
  }
  const isFailure = !response.ok;
  const body = responseBody(response.body, {
    release: request.release,
    // Of any other the client gets the message that answers the request, if there is one.
    onWhole: isFailure ? request.answered : undefined,
    // A stream can have been cut before its answer.
    onCapped: isFailure || isJson ? request.answered : undefined,
  });
  request.endWith(body.finish);
  const { status, statusText } = response;
  return new Response(body.stream, { status, statusText, headers: response.headers });
}
