import { addAbortListener } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";

import type { Json } from "@quasit/core";

import { Body, type BodyLimits } from "./body.js";
import { BodyRefusal } from "./refusal.js";

export interface BodyReaderLimits extends BodyLimits {
  /** How many bodies may be read at once. One more is refused, not queued. */
  readonly active: number;
}

/**
 * Within these the longest stall measured is well under a second, and Postgres ends a session whose transaction this
 * process leaves idle for five.
 */
export const bodyReaderLimits: BodyReaderLimits = { bytes: 1_048_576, depth: 64, values: 50_000, active: 8 };

/** A request's body, with what its headers say of it. */
export interface BodyInput {
  readonly stream: ReadableStream<Uint8Array>;
  readonly signal: AbortSignal;
  /** Enough to refuse a body by, but never believed otherwise. */
  readonly declaredBytes?: number | undefined;
  readonly contentEncoding?: string | undefined;
}

/** The value of a body beside the exact bytes it was read from, a byte-order mark included. The caller owns both. */
export interface ExactBody {
  readonly value: Json;
  readonly bytes: Uint8Array;
}

/**
 * Reads JSON bodies, each at most once and within limits that are checked while the bytes arrive. The limit on bodies
 * read at once is of one reader, so all that read bodies in a process must share it.
 */
export class BodyReader {
  readonly #limits: BodyReaderLimits;
  #active = 0;
  #lastTurn: Promise<void> = Promise.resolve();

  constructor(limits: Partial<BodyReaderLimits> = {}) {
    this.#limits = { ...bodyReaderLimits, ...limits };
  }

  /** The body's value. Rejects with a `BodyRefusal` when the body is not read, and then cancels its stream. */
  read(input: BodyInput): Promise<Json> {
    return this.#take(input, body => body.build());
  }

  /** As `read`, for a caller to whom the spelling matters too. Both are of the one read. */
  readExact(input: BodyInput): Promise<ExactBody> {
    return this.#take(input, body => ({ value: body.build(), bytes: body.bytes() }));
  }

  async #take<Taken>(input: BodyInput, take: (body: Body) => Taken): Promise<Taken> {
    const { stream, signal } = input;
    const source = readerOf(stream);
    // Not awaited, since the producer may never answer. It ends a read that is waiting for a chunk.
    const cancel = () => void source.cancel().catch(() => undefined);
    // An earlier listener can keep an abort from those that `addEventListener` adds, but not from this.
    const listening = addAbortListener(signal, cancel);
    try {
      this.#refuseUnread(input);
      return await this.#inSlot(async () => take(await this.#readBody(source, signal)));
    } catch (error) {
      cancel();
      throw error;
    } finally {
      listening[Symbol.dispose]();
    }
  }

  #refuseUnread({ signal, declaredBytes = 0, contentEncoding = "identity" }: BodyInput) {
    refuseAborted(signal);
    if (contentEncoding.toLowerCase() !== "identity") {
      throw new BodyRefusal("unsupported_encoding");
    }
    if (declaredBytes > this.#limits.bytes) {
      throw new BodyRefusal("too_large");
    }
  }

  async #inSlot<Value>(work: () => Promise<Value>) {
    if (this.#active >= this.#limits.active) {
      throw new BodyRefusal("busy");
    }
    this.#active += 1;
    try {
      return await work();
    } finally {
      // Only after a turn of the event loop, so that bodies that follow each other are not one stall.
      setImmediate(() => {
        this.#active -= 1;
      });
    }
  }

  async #readBody(source: ReadableStreamDefaultReader<Uint8Array>, signal: AbortSignal) {
    const body = new Body(this.#limits);
    while (await keepNext(source, body)) {
      // A turn even for an empty chunk: an endless supply of them would otherwise never let the event loop go.
      await this.#turn(signal);
      body.check();
    }
    await this.#turn(signal);
    return body;
  }

  /** Each turn of the event loop goes to one body, so that work that is ready together is not one stall. */
  async #turn(signal: AbortSignal) {
    this.#lastTurn = this.#lastTurn.then(() => nextTurn());
    await this.#lastTurn;
    refuseAborted(signal);
  }
}

/** Nothing more comes of a stream that is locked: another has read it, or is reading it. */
function readerOf(stream: ReadableStream<Uint8Array>) {
  try {
    return stream.getReader();
  } catch {
    throw new BodyRefusal("aborted");
  }
}

/** Whether there was a chunk. It is let go before the caller waits again. */
async function keepNext(source: ReadableStreamDefaultReader<Uint8Array>, body: Body) {
  const { value } = await source.read().catch(() => {
    throw new BodyRefusal("aborted");
  });
  if (value) {
    body.keep(value);
  }
  return value !== undefined;
}

function refuseAborted(signal: AbortSignal) {
  if (signal.aborted) {
    throw new BodyRefusal("aborted");
  }
}
