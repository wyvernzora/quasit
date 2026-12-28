/** Room for a 1 MiB result sent twice, as the spec suggests, plus JSON-RPC and event-stream framing. */
const maxMcpResponseBytes = 4194304;

/**
 * The body of one response, capped. `release` runs once, whichever way the body ends: read to its end,
 * errored, cancelled by its reader, past the cap, or finished early because its request has settled.
 * Past the cap it errors, so its request fails instead of waiting for the deadline.
 */
export function responseBody(body: ReadableStream<Uint8Array>, release: () => void) {
  // Called plainly, never as a method of the body.
  const capped = new CappedBody(body.getReader(), () => {
    release();
  });
  return {
    stream: capped.stream,
    finish: () => {
      capped.end();
    },
  };
}

class CappedBody {
  readonly stream: ReadableStream<Uint8Array>;
  readonly #reader: ReadableStreamDefaultReader<Uint8Array>;
  readonly #release: () => void;
  #total = 0;
  #ended = false;
  #control: ReadableStreamDefaultController<Uint8Array> | undefined;

  constructor(reader: ReadableStreamDefaultReader<Uint8Array>, release: () => void) {
    this.#reader = reader;
    this.#release = release;
    this.stream = new ReadableStream<Uint8Array>({
      start: controller => {
        this.#control = controller;
      },
      pull: controller => this.#pull(controller),
      cancel: () => {
        this.#control = undefined;
        this.end();
      },
    });
  }

  end(error?: Error) {
    if (this.#ended) {
      return;
    }
    this.#ended = true;
    this.#release();
    if (error) {
      this.#control?.error(error);
    } else {
      this.#control?.close();
    }
    this.#reader.cancel().catch(() => undefined);
  }

  async #pull(controller: ReadableStreamDefaultController<Uint8Array>) {
    let chunk;
    try {
      chunk = await this.#reader.read();
    } catch (error) {
      this.end(error instanceof Error ? error : new Error("Response failed"));
      return;
    }
    if (this.#ended) {
      return;
    }
    if (chunk.done) {
      this.end();
      return;
    }
    this.#total += chunk.value.byteLength;
    if (this.#total <= maxMcpResponseBytes) {
      controller.enqueue(chunk.value);
      return;
    }
    this.end(new Error("Response exceeded the size cap"));
  }
}
