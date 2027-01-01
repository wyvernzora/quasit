import type { IncomingMessage } from "node:http";
import type { Readable } from "node:stream";

const statusesWithoutBody = new Set([204, 205, 304]);

/** The response as the platform's own. Its headers are those of the wire, though its `body` is given decoded. */
export function webResponse(method: string, received: IncomingMessage, body: Readable): Response {
  const { statusCode: status = 0, rawHeaders } = received;
  const hasBody = method !== "HEAD" && !statusesWithoutBody.has(status);
  if (status === 205) {
    // The one answer without a body that Node reads on for, as long as the server leaves it open.
    body.destroy();
  } else if (!hasBody) {
    // Read to its end, which is at once, so that the connection can serve the next request.
    body.resume();
  }
  try {
    return new Response(hasBody ? webStream(body) : null, { status, headers: webHeaders(rawHeaders) });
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

/** Node's list holds each value behind its name. */
function webHeaders(raw: readonly string[]) {
  const headers = new Headers();
  for (let index = 1; index < raw.length; index += 2) {
    headers.append(raw[index - 1] ?? "", raw[index] ?? "");
  }
  return headers;
}
