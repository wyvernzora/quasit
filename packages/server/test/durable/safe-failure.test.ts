import { inspect } from "node:util";

import { DBOSJSON, deserializeResError, serializeResError } from "@dbos-inc/dbos-sdk/internal/serialization";
import { expect, it } from "vitest";

import { codes, QuasitError, ToolError } from "@quasit/core";

import { RecordRefusal, refusalCodes } from "../../src/durable/refusal.js";
import { SafeFailure, safeFailure } from "../../src/durable/safe-failure.js";

/** The error with the sentinel wherever an error can hold one. */
const loaded = (error: Error) =>
  Object.assign(error, { stack: "sentinel", cause: new Error("sentinel"), own: { sentinel: "sentinel" } });

it.each([
  ["an exception", loaded(new Error("sentinel")), "internal"],
  ["a failure of the server", loaded(new QuasitError(codes.limit, "sentinel")), "limit"],
  ["what a tool reported", loaded(new ToolError("sentinel")), "internal"],
  ["a refused record", loaded(new RecordRefusal(refusalCodes.unreadable, "sentinel")), "record_unreadable"],
  ["several errors", loaded(new AggregateError([new Error("sentinel")], "sentinel")), "internal"],
  ["a code from elsewhere", Object.assign(new Error("sentinel"), { code: "limit" }), "internal"],
  ["a code of no list", Object.assign(new QuasitError(codes.limit, ""), { code: "sentinel" }), "internal"],
  ["text", "sentinel", "internal"],
  ["nothing", undefined, "internal"],
])("%s becomes a code and nothing else", async (_, thrown, code) => {
  const failure = safeFailure(thrown);
  expect(failure).toBeInstanceOf(SafeFailure);
  expect(failure.code).toBe(code);
  const stored = (await serializeResError(failure, DBOSJSON, undefined)).serializedValue;
  expect(DBOSJSON.parse(stored)).toEqual({ name: "SafeFailure", message: code, code });
  expect(failure.stack).toBeUndefined();
  expect(failure.cause).toBeUndefined();
  expect(inspect([failure, stored], { showHidden: true, depth: 9 })).not.toContain("sentinel");
});

it("a value whose every read throws is internal", () => {
  const refuse = () => {
    throw new Error("sentinel");
  };
  const hostile = new Proxy({}, { get: refuse, getPrototypeOf: refuse, has: refuse, ownKeys: refuse });
  expect(safeFailure(hostile).code).toBe("internal");
});

it("a failure that the library stored and gave back keeps its code", async () => {
  const { serializedValue, serialization } = await serializeResError(new SafeFailure("timeout"), DBOSJSON, undefined);
  const revived = await deserializeResError(serializedValue, serialization, DBOSJSON);
  expect(revived).not.toBeInstanceOf(SafeFailure);
  expect(safeFailure(revived).code).toBe("timeout");
});

it("a failure given back with its name and message alone keeps its code, and any other message is internal", () => {
  const revived = (message: string) => Object.assign(new Error(message), { name: "SafeFailure" });
  expect(safeFailure(revived("record_too_large")).code).toBe("record_too_large");
  expect(safeFailure(revived("sentinel")).code).toBe("internal");
});
