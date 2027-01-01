import type { Readable } from "node:stream";

const statusesWithoutBody = new Set([204, 205, 304]);

export interface ReceivedResponse {
  readonly status: number;
  /** Each name with its value, as often as the server sent it. */
  readonly headers: Iterable<readonly [string, string]>;
  /** Decoded. */
  readonly body: Readable;
}

/** The response as the platform's own. Its headers are those of the wire, though its body is decoded. */
export function webResponse(method: string, { status, headers, body }: ReceivedResponse): Response {
  const hasBody = method !== "HEAD" && !statusesWithoutBody.has(status);
  if (!hasBody) {
    // Read to its end, which is at once, so that the connection can serve the next request.
    body.resume();
  }
  try {
    return new Response(hasBody ? webStream(body) : null, { status, headers: webHeaders(headers) });
  } catch (error) {
    // Such as a status past 599, which the platform's response refuses.
    body.destroy();
    throw error;
  }
}

/**
 * Written out, since `Readable.toWeb` throws outside every promise when a chunk comes after the cancellation, and a
 * stream made from the iterator waits for the next chunk before it lets go of the connection.
 */
function webStream(body: Readable) {
  const chunks = body[Symbol.asyncIterator]() as AsyncIterator<Uint8Array, undefined>;
  return new ReadableStream<Uint8Array>(
    {
      pull: async controller => {
        const { done, value } = await chunks.next();
        if (done) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      },
      cancel: () => {
        body.destroy();
      },
    },
    { highWaterMark: 0 },
  );
}

function webHeaders(given: ReceivedResponse["headers"]) {
  const headers = new Headers();
  for (const [name, value] of given) {
    headers.append(name, value);
  }
  return headers;
}
