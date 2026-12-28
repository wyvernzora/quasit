/** Room for a 1 MiB result sent twice, as the spec suggests, plus JSON-RPC and event-stream framing. */
const maxMcpResponseBytes = 4194304;

/**
 * The body of one response, capped. `release` runs once, whichever way the body ends: read to its end,
 * errored, cancelled by its reader, past the cap, or finished early because its request has settled.
 * Past the cap it errors, so its request fails instead of waiting for the deadline.
 */
export function responseBody(body: ReadableStream<Uint8Array>, release: () => void) {
  const reader = body.getReader();
  let total = 0;
  let ended = false;
  let control: ReadableStreamDefaultController<Uint8Array> | undefined;
  function end(error?: Error) {
    if (ended) return;
    ended = true;
    release();
    if (error) control?.error(error);
    else control?.close();
    reader.cancel().catch(() => undefined);
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      control = controller;
    },
    async pull(controller) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (error) {
        end(error instanceof Error ? error : new Error("Response failed"));
        return;
      }
      if (ended) return;
      if (chunk.done) {
        end();
        return;
      }
      total += chunk.value.byteLength;
      if (total <= maxMcpResponseBytes) {
        controller.enqueue(chunk.value);
        return;
      }
      end(new Error("Response exceeded the size cap"));
    },
    cancel() {
      control = undefined;
      end();
    },
  });
  return {
    stream,
    finish: () => {
      end();
    },
  };
}
