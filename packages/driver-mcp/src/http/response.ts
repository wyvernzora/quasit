/** Room for a 1 MiB result sent twice, as the spec suggests, plus JSON-RPC and event-stream framing. */
const maxMcpResponseBytes = 4194304;

interface BodyEnds {
  readonly release: () => void;
  readonly onWhole: (() => void) | undefined;
  readonly onCapped: (() => void) | undefined;
}

/**
 * The body of one response, capped. `release` runs once, whichever way the body ends: read to its end,
 * errored, cancelled by its reader, past the cap, or finished early because its request has settled.
 * Past the cap it errors, so its request fails instead of waiting for the deadline. Before that `onWhole` or `onCapped`
 * runs if it was read to its end or past the cap.
 */
export function responseBody(body: ReadableStream<Uint8Array>, ends: BodyEnds) {
  const capped = new CappedBody(body.getReader(), ends);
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
  readonly #ends: BodyEnds;
  #total = 0;
  #ended = false;
  #control: ReadableStreamDefaultController<Uint8Array> | undefined;

  constructor(reader: ReadableStreamDefaultReader<Uint8Array>, ends: BodyEnds) {
    this.#reader = reader;
    this.#ends = ends;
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
    this.#ends.release();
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
      this.#ends.onWhole?.();
      this.end();
      return;
    }
    this.#total += chunk.value.byteLength;
    if (this.#total <= maxMcpResponseBytes) {
      controller.enqueue(chunk.value);
      return;
    }
    this.#ends.onCapped?.();
    this.end(new Error("Response exceeded the size cap"));
  }
}
