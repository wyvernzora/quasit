import { codes, QuasitError } from "@quasit/core";

/** A byte-order mark is one of the author's characters here. */
const strictDecoder = () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Text as UTF-8, each after its length in bytes as an unsigned 64-bit big-endian number. */
export function encodeFields(fields: readonly string[]): Uint8Array {
  const parts = fields.flatMap(field => {
    if (!field.isWellFormed()) {
      throw new QuasitError(codes.invalid, "Text to save is not well-formed Unicode");
    }
    const bytes = Buffer.from(field);
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(bytes.length));
    return [length, bytes];
  });
  return Buffer.concat(parts);
}

/** The first `most` texts that `encodeFields` was given. Throws a plain error for other bytes, as far as it reads. */
export function decodeFields(encoded: Uint8Array, most = Infinity): string[] {
  const bytes = Buffer.from(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  const fields: string[] = [];
  let at = 0;
  while (at < bytes.length && fields.length < most) {
    const start = at + 8;
    const end = start + Number(bytes.readBigUInt64BE(at));
    if (end > bytes.length) {
      throw new RangeError("A field is cut short");
    }
    fields.push(strictDecoder().decode(bytes.subarray(start, end)));
    at = end;
  }
  return fields;
}
