import { expect, it } from "vitest";

import type { GivenAnswer } from "../../../src/durable/frames/saved-run/body.js";
import type { SavedModelGrant, TestMay } from "../../../src/saved/admit/asked.js";
import { testDigests } from "../../../src/saved/admit/test-digests.js";
import type { VersionId } from "../../../src/saved/identity/ids.js";
import { id } from "../../support/saved/saving.js";

const send = { kind: "connection", id: id("c1"), tool: "send" } as const;
const clock = { kind: "builtin", id: id("b1") } as const;
const grant: SavedModelGrant = {
  ...{ taskId: id("t1"), version: "v1" as VersionId, provider: "a", model: "b" },
  ...{ maxRequests: 1, maxTokens: 10 },
};
const other = { ...grant, model: "c" };
const may: TestMay = { live: [send, clock], modelGrants: [grant, other] };
const mock: GivenAnswer = { target: send, kind: "mock", output: { a: 1, b: 2 } };
const recorded: GivenAnswer = { target: send, kind: "recorded", input: {}, output: {} };
const digests = testDigests(may, [mock, recorded]);

it("is the same for a test that is said in another way", () => {
  const turned = {
    live: [clock, { tool: "send", id: send.id, kind: send.kind }],
    modelGrants: [other, { ...Object.fromEntries(Object.entries(grant).reverse()) }] as SavedModelGrant[],
  };
  expect(testDigests(turned, [mock, recorded])).toEqual(digests);
});

it.each<[string, "permissions" | "fixtures", TestMay, Parameters<typeof testDigests>[1]]>([
  ["a tool less", "permissions", { ...may, live: [send] }, [mock, recorded]],
  ["a larger grant", "permissions", { ...may, modelGrants: [{ ...grant, maxTokens: 11 }, other] }, [mock, recorded]],
  ["its answers in another order", "fixtures", may, [recorded, mock]],
  ["another answer", "fixtures", may, [{ ...mock, output: { a: 1, b: 3 } }, recorded]],
  ["no answers", "fixtures", may, []],
  ["a case", "fixtures", may, { id: "k1", taskId: id("t1"), version: "v1", digest: "d" } as never],
])("is another for a test with %s", (_, changed, asked, given) => {
  const found = testDigests(asked, given);
  const same = changed === "permissions" ? "fixtures" : "permissions";
  expect(found[changed]).not.toBe(digests[changed]);
  expect(found[same]).toBe(digests[same]);
});
