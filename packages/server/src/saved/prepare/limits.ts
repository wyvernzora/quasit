import { codes, QuasitError } from "@quasit/core";

import { bodyReaderLimits } from "../input/reader.js";

import { maxProductBytes } from "./product.js";

export interface PreparationLimits {
  /** For one item, with the start of the process where there is none. */
  readonly timeoutMs: number;
  /** The process's V8 heap for long-lived objects, in MiB. */
  readonly memoryMb: number;
  /** Of a stored version, whose pins can be many times what its author wrote in one request. */
  readonly recordBytes: number;
  /** Of each text that an author writes, in UTF-8. Some have a lower bound of their own. */
  readonly textBytes: number;
  readonly productBytes: number;
}

/** A lower limit on a text or a product changes what an author is refused, so all that store results share one. */
export const preparationLimits: PreparationLimits = {
  timeoutMs: 30_000,
  memoryMb: 256,
  recordBytes: 32 * 1024 * 1024,
  textBytes: bodyReaderLimits.bytes,
  productBytes: maxProductBytes,
};

/** The usual limits with those given in place of theirs, none of which may be higher. */
export function lowered(given: Partial<PreparationLimits>): PreparationLimits {
  const limits = { ...preparationLimits, ...given };
  for (const [name, most] of Object.entries(preparationLimits) as [keyof PreparationLimits, number][]) {
    if (!Number.isSafeInteger(limits[name]) || limits[name] < 1 || limits[name] > most) {
      throw new QuasitError(codes.invalid, `Expected 1 to ${String(most)} as ${name}`);
    }
  }
  return limits;
}

/** Whether a stored version of so many bytes is prepared at all. Ask it of the length alone, before the bytes are read. */
export const fitsRecord = (bytes: number, { recordBytes } = preparationLimits) => bytes <= recordBytes;
