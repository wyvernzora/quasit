import { jsonParser, type Token, type TokenName, type TokenSource } from "stream-json/core/parser.js";

import { BodyRefusal } from "./refusal.js";

export interface ValueLimits {
  /** How many arrays and objects may be open at once. */
  readonly depth: number;
  /** Every value counts, the outermost and each array and object too, but not a name. */
  readonly values: number;
}

/** The tokenizer answers all the tokens of a text at once, so a longer one would cost their memory before a refusal. */
const pieceLength = 16_384;

/** One token for each value, which for a string is its start. */
const valueTokens: ReadonlySet<TokenName> = new Set([
  "startObject",
  "startArray",
  "startString",
  "numberValue",
  "trueValue",
  "falseValue",
  "nullValue",
]);

/** Refuses JSON text, as it arrives, for what `JSON.parse` would let pass. */
export class TokenCheck {
  readonly #tokenize: TokenSource;
  readonly #maxValues: number;
  /** The names of each open object, the innermost last. */
  readonly #names: Set<string>[] = [];
  #values = 0;

  constructor({ depth, values }: ValueLimits) {
    // A string comes in parts, none of which splits a surrogate pair, so that a long one is not held here.
    this.#tokenize = jsonParser({ maxDepth: depth, packStrings: false, streamKeys: false, streamNumbers: false });
    this.#maxValues = values;
  }

  get values() {
    return this.#values;
  }

  write(text: string) {
    for (let start = 0; start < text.length; start += pieceLength) {
      for (const token of this.#tokens(text.slice(start, start + pieceLength))) {
        this.#check(token);
      }
    }
  }

  /** A space ends a number or a word that is still held. Text that was cut short passes: `JSON.parse` refuses it. */
  end() {
    this.write(" ");
  }

  #tokens(piece: string) {
    try {
      const tokens = this.#tokenize(piece);
      return typeof tokens === "symbol" ? [] : tokens.values;
    } catch (error) {
      // The tokenizer has a `RangeError` for its depth and a plain `Error` for its grammar, as the host has for its own
      // failures. Only the text tells them apart.
      if (!(error instanceof Error && error.message.toLowerCase().startsWith("parser"))) {
        throw error;
      }
      throw new BodyRefusal(error instanceof RangeError ? "too_deep" : "malformed");
    }
  }

  #check(token: Token) {
    if (valueTokens.has(token.name)) {
      this.#countValue();
    }
    switch (token.name) {
      case "startObject":
        this.#names.push(new Set());
        break;
      case "endObject":
        this.#names.pop();
        break;
      case "keyValue":
        this.#checkName(token.value);
        break;
      case "stringChunk":
        refuseUnless(token.value.isWellFormed());
        break;
      case "numberValue":
        refuseUnless(Number.isFinite(Number(token.value)));
        break;
    }
  }

  #countValue() {
    this.#values += 1;
    if (this.#values > this.#maxValues) {
      throw new BodyRefusal("too_many_values");
    }
  }

  #checkName(name: string) {
    refuseUnless(name.isWellFormed());
    const names = this.#names.at(-1);
    if (names?.has(name)) {
      throw new BodyRefusal("repeated_name");
    }
    names?.add(name);
  }
}

function refuseUnless(wellFormed: boolean) {
  if (!wellFormed) {
    throw new BodyRefusal("malformed");
  }
}
