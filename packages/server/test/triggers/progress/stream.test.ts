import { expect, test } from "vitest";

import { reuseProgress } from "../../../src/triggers/progress/stream.js";
import { helperChanged, requirements, saved, stream } from "../../support/trigger-progress.js";

test("a changed source helper blocks the saved cursor", () => {
  expect(reuseProgress(saved, helperChanged)).toEqual({
    kind: "changed",
    changed: ["sourceClosureDigest"],
    requires: "choice",
  });
});

test("a change that leaves the source alone keeps the cursor", () => {
  expect(reuseProgress(saved, { ...stream })).toEqual({ kind: "reuse", progress: saved });
});

test("a first use binds progress without a cursor", () => {
  expect(reuseProgress(undefined, stream)).toEqual({ kind: "bind", progress: { stream, revision: 0n } });
});

test.each(requirements)("a changed %s requires a %s", (field, requires) => {
  const current = { ...stream, [field]: "other" };
  expect(reuseProgress(saved, current)).toEqual({ kind: "changed", changed: [field], requires });
});

test("a changed account requires a clear whatever else changed", () => {
  expect(reuseProgress(saved, { ...stream, account: "other", format: "other" })).toEqual({
    kind: "changed",
    changed: ["account", "format"],
    requires: "clear",
  });
});

test("an account that could not be verified blocks reuse", () => {
  const current = { ...stream, account: undefined };
  const unproven = { kind: "unproven", missing: ["account"] };
  expect(reuseProgress(saved, current)).toEqual(unproven);
  expect(reuseProgress({ ...saved, stream: current }, current)).toEqual(unproven);
  expect(reuseProgress(undefined, current)).toEqual(unproven);
});

test("evidence missing from the saved stream alone blocks reuse", () => {
  const unproven = { ...saved, stream: { ...stream, account: undefined } };
  expect(reuseProgress(unproven, stream)).toEqual({ kind: "unproven", missing: ["account"] });
});

test("an empty string proves nothing", () => {
  const current = { ...stream, account: "" };
  expect(reuseProgress({ ...saved, stream: current }, current)).toEqual({ kind: "unproven", missing: ["account"] });
});
