import { expect, test } from "vitest";

import { decodeCursor, decodeStream, encodeCursor, encodeStream } from "../../../src/store/polls/encoded.js";
import { stream } from "../../support/trigger-progress.js";

const key = { automationId: "other", sourceId: "another" };
const bytesOf = (text: string) => Buffer.from(text);

test("a cursor is stored as it was returned, a negative zero and the order of its keys included", () => {
  const cursor = JSON.parse('{"b":-0,"a":[null,"\\ud800"],"__proto__":1}') as object as never;
  const bytes = encodeCursor(cursor);
  expect(Buffer.from(bytes).toString()).toBe('{"form":1,"cursor":{"b":-0,"a":[null,"\\ud800"],"__proto__":1}}');
  expect(encodeCursor(decodeCursor(bytes))).toEqual(bytes);
});

test("the evidence of a stream takes its automation and its source from the row that it is in", () => {
  const moved = decodeStream(key, encodeStream(stream));
  expect(moved).toEqual({ ...stream, ...key });
});

test.each([
  ["another form of cursor", () => decodeCursor(bytesOf('{"form":2,"cursor":1}'))],
  ["a cursor that is cut short", () => decodeCursor(bytesOf('{"form":1,"cur'))],
  ["evidence without an account", () => decodeStream(key, encodeStream({ ...stream, account: undefined }))],
])("%s is not read", (_, decode) => {
  expect(decode).toThrow("The stored progress of a trigger cannot be read");
});
