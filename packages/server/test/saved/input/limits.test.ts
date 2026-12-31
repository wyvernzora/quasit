import { expect, it } from "vitest";

import { BodyReader } from "../../../src/saved/input/reader.js";
import { outcome, producer, readParts, turns } from "../../support/saved/body-streams.js";

const { signal } = new AbortController();

it("refuses a body at the chunk that passes the limit on bytes, while its producer holds the next", async () => {
  const { stream, seen } = producer(['["abc",', "not JSON"], "holds");
  expect(await outcome(new BodyReader({ bytes: 14 }).read({ stream, signal }))).toBe("too_large");
  expect(seen).toEqual({ pulls: 2, cancelled: true });
});

it("refuses a body too deep before the rest of it is asked for", async () => {
  const { stream, seen } = producer(["[[", "[", "]]]"], "holds");
  expect(await outcome(new BodyReader({ depth: 2 }).read({ stream, signal }))).toBe("too_deep");
  expect(seen).toEqual({ pulls: 2, cancelled: true });
});

it("counts bytes and not characters", async () => {
  expect(await outcome(readParts(new BodyReader({ bytes: 5 }), ['"é€"']))).toBe("too_large");
  expect(await outcome(readParts(new BodyReader({ bytes: 7 }), ['"é€"']))).toEqual({ value: "é€" });
});

it.each<[string, object, string, string, string]>([
  ["bytes", { bytes: 6 }, "[1, 2]", "[1, 20]", "too_large"],
  ["bytes, with space after the value", { bytes: 6 }, "[1,2] ", "[1,2]  ", "too_large"],
  ["depth", { depth: 3 }, '[{"a":[1]},[[]]]', '[{"a":[{}]}]', "too_deep"],
  ["values", { values: 8 }, '{"a":"x","b":[1,null,true,false,{}]}', '["x",2,3,4,5,6,7,8]', "too_many_values"],
  ["values of one kind", { values: 3 }, '["a","b"]', '["a","b","c"]', "too_many_values"],
])("takes a body at the limit on %s, and refuses one past it", async (_case, limits, at, past, reason) => {
  const reader = new BodyReader(limits);
  expect(await outcome(readParts(reader, [at]))).toEqual({ value: JSON.parse(at) as unknown });
  expect(await outcome(readParts(reader, [past]))).toBe(reason);
  expect(await outcome(readParts(reader, past))).toBe(reason);
});

it("refuses a chunk by its first part, before the rest of it is tokens", async () => {
  const body = `[1,2,3${" ".repeat(20_000)}not JSON`;
  expect(await outcome(readParts(new BodyReader({ values: 2 }), [body]))).toBe("too_many_values");
});

it("has the limits that its cost was measured at", async () => {
  const reader = new BodyReader();
  const nested = (depth: number) => "[".repeat(depth) + "]".repeat(depth);
  const zeros = (values: number) =>
    `[${Array(values - 1)
      .fill(0)
      .join(",")}]`;
  const text = (bytes: number) => `"${"a".repeat(bytes - 2)}"`;
  for (const [body, past, reason] of [
    [nested(64), nested(65), "too_deep"],
    [zeros(50_000), zeros(50_001), "too_many_values"],
    [text(1_048_576), text(1_048_577), "too_large"],
  ] as const) {
    await expect(readParts(reader, [body])).resolves.toEqual(JSON.parse(body));
    await expect(readParts(reader, [past])).rejects.toMatchObject({ reason, code: "limit" });
  }
  await turns(1);
  const controller = new AbortController();
  const read = () => outcome(reader.read({ stream: producer(["["], "holds").stream, signal: controller.signal }));
  const eight = Array.from({ length: 8 }, read);
  expect(await read()).toBe("busy");
  controller.abort();
  expect(new Set(await Promise.all(eight))).toEqual(new Set(["aborted"]));
});

it.each([
  ["a declared length past the limit", { declaredBytes: 5 }, "too_large"],
  ["a compressed body", { contentEncoding: "gzip" }, "unsupported_encoding"],
  ["a body encoded twice", { contentEncoding: "identity, br" }, "unsupported_encoding"],
  ["a read that was stopped before", { signal: AbortSignal.abort() }, "aborted"],
])("refuses %s before it reads any of it", async (_case, told, reason) => {
  const { stream, seen } = producer(["1"]);
  expect(await outcome(new BodyReader({ bytes: 4 }).read({ signal, ...told, stream }))).toBe(reason);
  expect(seen).toEqual({ pulls: 0, cancelled: true });
});

it("counts the bytes that come, whatever length was declared", async () => {
  const reader = new BodyReader({ bytes: 4 });
  expect(await outcome(readParts(reader, ["[1,", "2]"], { declaredBytes: 1 }))).toBe("too_large");
  expect(await outcome(readParts(reader, ["1"], { declaredBytes: 4, contentEncoding: "Identity" }))).toEqual({
    value: 1,
  });
});
