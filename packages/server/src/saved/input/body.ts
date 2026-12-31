import type { Json } from "@quasit/core";

import { BodyRefusal } from "./refusal.js";
import { TokenCheck, type ValueLimits } from "./token-check.js";

export interface BodyLimits extends ValueLimits {
  readonly bytes: number;
}

/** One body as it arrives: its bytes, and what its tokens have shown so far. */
export class Body {
  /** One buffer of the largest size, since a chunk may be a byte, or a small view of a large buffer. */
  readonly #bytes: Buffer;
  readonly #tokens: TokenCheck;
  readonly #decoder = strictDecoder();
  #length = 0;
  #checked = 0;

  constructor(limits: BodyLimits) {
    this.#bytes = Buffer.allocUnsafeSlow(limits.bytes);
    this.#tokens = new TokenCheck(limits);
  }

  /** Copies the chunk, so that the caller's buffer can go. */
  keep(chunk: Uint8Array) {
    if (chunk.length > this.#bytes.length - this.#length) {
      throw new BodyRefusal("too_large");
    }
    this.#bytes.set(chunk, this.#length);
    this.#length += chunk.length;
  }

  /** Checks what was kept since the last check. */
  check() {
    const added = this.#bytes.subarray(this.#checked, this.#length);
    this.#checked = this.#length;
    this.#tokens.write(refuseMalformed(() => this.#decoder.decode(added, { stream: true })));
  }

  /** The value of the whole body, all of it checked. */
  build(): Json {
    this.#tokens.end();
    const text = this.#bytes.subarray(0, this.#length);
    const value = refuseMalformed(() => JSON.parse(strictDecoder().decode(text)) as Json);
    // The tokens were another parser's. What the two read differently was not checked.
    if (countValues(value) !== this.#tokens.values) {
      throw new BodyRefusal("malformed");
    }
    return value;
  }

  /** A copy of the bytes that came, which does not hold on to the rest of the buffer. */
  bytes(): Uint8Array {
    return new Uint8Array(this.#bytes.subarray(0, this.#length));
  }
}

const strictDecoder = () => new TextDecoder("utf-8", { fatal: true });

function refuseMalformed<Read>(read: () => Read) {
  try {
    return read();
  } catch {
    throw new BodyRefusal("malformed");
  }
}

/** Recursive, which the limit on depth makes safe. */
function countValues(value: Json): number {
  let count = 1;
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) {
      count += countValues(child);
    }
  }
  return count;
}
