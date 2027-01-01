import { isJsonContentType } from "@modelcontextprotocol/client";

import { responseBody } from "./response.js";

type TrackedRequest = ReturnType<typeof trackRequest>;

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
  if (isJsonContentType(response.headers.get("content-type") ?? "")) {
    answeredAsJson.add(request.id);
  }
  const body = responseBody(response.body, request.release);
  request.endWith(body.finish);
  const { status, statusText } = response;
  return new Response(body.stream, { status, statusText, headers: response.headers });
}
