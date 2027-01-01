import type { IncomingMessage } from "node:http";
import { PassThrough, pipeline, type Readable, type Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate, createZstdDecompress } from "node:zlib";

const decoders = new Map<string, () => Transform>([
  ["gzip", createGunzip],
  ["x-gzip", createGunzip],
  ["deflate", createInflate],
  ["br", createBrotliDecompress],
  ["zstd", createZstdDecompress],
]);

/** Each holds memory of its own, and a header has room for thousands. */
const maxEncodings = 5;

/**
 * The body without its encodings. One that names an encoding that is not known stays as it is. It is read ahead as far
 * as the buffers of the streams go, so a small body lets go of its connection also when nobody reads it.
 */
export function decoded(response: IncomingMessage): Readable {
  const elements = (response.headers["content-encoding"] ?? "").split(",").map(name => name.trim().toLowerCase());
  // A list can have empty elements, which mean nothing.
  const names = elements.filter(name => name !== "");
  if (names.length > maxEncodings) {
    throw new Error("The response has too many encodings");
  }
  const known = names.flatMap(name => decoders.get(name) ?? []);
  // An empty body has nothing to decode, and a decoder would fail it as cut off.
  const isPlain = names.length === 0 || known.length < names.length || response.headers["content-length"] === "0";
  const stages = isPlain ? [new PassThrough()] : known.reverse().map(decoder => decoder());
  return stages.reduce<Readable>((body, stage) => pipeline(body, stage, () => undefined), response);
}
