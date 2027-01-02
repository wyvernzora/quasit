import { expect, it } from "vitest";

import { compileSchema, type JsonObject, ToolError } from "@quasit/core";

import { privateTools, privateToolState } from "../../../src/engine/tools/private/state.js";
import { dueAt } from "../../../src/engine/tools/wait.js";

/** Far from the process's clock, which decides nothing here. */
const start = Date.UTC(2030, 0, 1);
const none = "This is no date and time with its zone. Give one that exists, such as 2027-02-01T09:00:00Z.";
const tooFar = "This date and time is more than 30 days ahead, and no wait is longer than that.";

it.each<[string, JsonObject, string]>([
  ["a time ahead", { at: "2030-01-01T09:00:00Z" }, "2030-01-01T09:00:00.000Z"],
  ["a time that has passed", { at: "2029-12-31T23:59:59Z" }, "2029-12-31T23:59:59.000Z"],
  ["a time in 30 days", { at: "2030-01-31T00:00:00Z" }, "2030-01-31T00:00:00.000Z"],
  ["a time of another zone", { at: "2030-01-01T09:00:00+02:00" }, "2030-01-01T07:00:00.000Z"],
  ["a fraction below a millisecond", { at: "2030-01-01T09:00:00.000999999999Z" }, "2030-01-01T09:00:00.000Z"],
  ["a number of seconds", { seconds: 90 }, "2030-01-01T00:01:30.000Z"],
])("%s is when a wait is due", (_, input, due) => {
  expect(new Date(dueAt(input, start)).toISOString()).toBe(due);
});

it.each([
  ["a second more than 30 days ahead", "2030-01-31T00:00:01Z", tooFar],
  ["a day that its month does not have", "2030-02-30T09:00:00Z", none],
  ["an hour that no day has", "2030-01-01T25:00:00Z", none],
  ["a time without its zone", "2030-01-01T09:00:00", none],
])("%s is refused", (_, at, message) => {
  expect(() => dueAt({ at }, start)).toThrow(new ToolError(message));
});

const asked = { title: "Send the letter", expiresInSeconds: 60 };
const long = (length: number) => "a".repeat(length);

/** Each with the rest of the input, and with what the member may be and what it may not. */
it.each([
  ["wait/for", "seconds", {}, [1, 2_592_000], [0, 2_592_001]],
  ["approval/request", "title", asked, ["a", long(200)], ["", long(201)]],
  ["approval/request", "details", asked, [long(20_000)], [long(20_001)]],
  ["approval/request", "expiresInSeconds", asked, [60, 2_592_000], [59, 2_592_001]],
  ["wait/until", "other", { at: "" }, [undefined], [1]],
  ["wait/for", "other", { seconds: 1 }, [undefined], [1]],
  ["approval/request", "other", asked, [undefined], [1]],
])("%s has limits for %s in its input", (name, member, rest, taken, refused) => {
  const validate = compileSchema(privateTools.get(name)?.contract.input ?? {});
  const isTaken = (value: unknown) => validate(JSON.parse(JSON.stringify({ ...rest, [member]: value })));
  expect(taken.map(isTaken)).toEqual(taken.map(() => true));
  expect(refused.map(isTaken)).toEqual(refused.map(() => false));
});

/** Calls of one test run, each at its number of seconds from the start. */
function calling() {
  const state = privateToolState();
  return async (tool: string, input: JsonObject, second = 0) =>
    (await state.apply({ tool, input, at: start + second * 1000 })).output;
}

it("a wait of a test answers at once with when the run would go on, and no time goes by", async () => {
  const call = calling();
  const entry = { namespace: "notes", key: "seen" };
  await call("kv/set", { ...entry, value: 1, ttlSeconds: 60 });
  await expect(call("wait/for", { seconds: 3600 }, 1)).resolves.toEqual({ at: "2030-01-01T01:00:01.000Z" });
  const until = { at: "2030-01-01T10:00:00+01:00" };
  await expect(call("wait/until", until, 2)).resolves.toEqual({ at: "2030-01-01T09:00:00.000Z" });
  const passed = { at: "2029-01-01T00:00:00Z" };
  await expect(call("wait/until", passed, 3)).resolves.toEqual({ at: "2030-01-01T00:00:03.000Z" });
  await expect(call("kv/get", entry, 4)).resolves.toEqual({ found: true, value: 1 });
});

const unanswered = new ToolError("A test asks nobody for an approval. Give the test an answer for this tool.");

it("an approval that the plan of a test does not answer fails", async () => {
  await expect(calling()("approval/request", asked)).rejects.toThrow(unanswered);
});

it("a test that holds a lease cannot wait or ask until it has given back every one", async () => {
  const call = calling();
  const waits = [
    ["wait/until", { at: "2030-01-01T09:00:00Z" }],
    ["wait/for", { seconds: 1 }],
    ["approval/request", asked],
  ] as const;
  const refused = async (second: number) => {
    for (const [tool, input] of waits) {
      const holding = new ToolError("Give back every lease first. A run that holds one cannot wait.");
      await expect(call(tool, input, second), tool).rejects.toThrow(holding);
    }
  };
  await call("lease/claim", { entries: [{ key: "a" }, { key: "b" }], ttlSeconds: 60 });
  await refused(1);
  await call("lease/release", { keys: ["a"] }, 2);
  await refused(3);
  await call("lease/release", { keys: ["b"] }, 4);
  await expect(call("wait/until", waits[0][1], 5)).resolves.toEqual({ at: "2030-01-01T09:00:00.000Z" });
  await expect(call("wait/for", waits[1][1], 5)).resolves.toEqual({ at: "2030-01-01T00:00:06.000Z" });
  await expect(call("approval/request", asked, 5)).rejects.toThrow(unanswered);
});
