import type { Dispatcher } from "undici";

const statusesWithoutBody = new Set([204, 205, 304]);

/** The response as the platform's own. Its headers are those of the wire, though its body is decoded. */
export function webResponse(method: string, { statusCode: status, headers, body }: Dispatcher.ResponseData): Response {
  const hasBody = method !== "HEAD" && !statusesWithoutBody.has(status);
  if (!hasBody) {
    body.destroy();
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
function webStream(body: Dispatcher.ResponseData["body"]) {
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

function webHeaders(given: Dispatcher.ResponseData["headers"]) {
  const headers = new Headers();
  for (const [name, values] of Object.entries(given)) {
    for (const value of [values ?? []].flat()) {
      headers.append(name, value);
    }
  }
  return headers;
}
