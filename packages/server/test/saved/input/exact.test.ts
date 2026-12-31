import { expect, it } from "vitest";

import { BodyReader } from "../../../src/saved/input/reader.js";
import { outcome, producer, turns } from "../../support/saved/body-streams.js";

const { signal } = new AbortController();
const readExact = (reader: BodyReader, parts: Iterable<string | Uint8Array>) =>
  reader.readExact({ signal, stream: producer(parts).stream });

it("gives the bytes as they came beside their value, however they are split", async () => {
  const body = Buffer.from('﻿ { "b": -0, "10": "\\u00e9\\r\\n", "2": 1.0e0 }\r\n');
  const value = { b: -0, 10: "é\r\n", 2: 1 };
  for (const parts of [
    [body],
    [body.subarray(0, 2), body.subarray(2)],
    Array.from(body, byte => Uint8Array.of(byte)),
  ]) {
    const read = await readExact(new BodyReader(), parts);
    expect(read.value).toStrictEqual(value);
    expect(Buffer.from(read.bytes).equals(body)).toBe(true);
  }
});

it("gives a copy of the used bytes alone, which the producer cannot change", async () => {
  const chunk = Buffer.from("[1]");
  const { bytes } = await readExact(new BodyReader(), [chunk]);
  chunk.fill(0);
  expect(Buffer.from(bytes).toString()).toBe("[1]");
  expect(bytes.buffer.byteLength).toBe(3);
});

it("holds an exact read to the same places, checks and refusals as any other", async () => {
  const reader = new BodyReader({ active: 1, depth: 1 });
  const controller = new AbortController();
  const held = outcome(reader.read({ stream: producer(["["], "holds").stream, signal: controller.signal }));
  await turns(3);
  expect(await outcome(readExact(reader, ["1"]))).toBe("busy");
  controller.abort();
  expect(await held).toBe("aborted");
  await turns(1);
  expect(await outcome(readExact(reader, ["[[1]]"]))).toBe("too_deep");
});
