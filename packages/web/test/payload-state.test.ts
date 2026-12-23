import { expect, test } from "vitest";

import { findCall } from "../src/failure.js";
import { inputState, outputState, stateLabel } from "../src/payload-state.js";
import { type Call, callTree } from "../src/trace.js";

import { corrected, failedAfterEffect, inProgress } from "./traces.js";

const call = (events: Parameters<typeof callTree>[0], status: string, id: string): Call => {
  const found = findCall(callTree(events, status), id);
  if (!found) throw new Error("Missing " + id);
  return found;
};

test("a value recorded is shown as it is, an empty one too, with the paths the policy hid", () => {
  expect(inputState(call(corrected, "succeeded", "classify"))).toEqual({
    kind: "value",
    value: { message: null },
    hidden: [["message"]],
  });
  const lookup = call(corrected, "succeeded", "lookup");
  expect(inputState(lookup)).toEqual({ kind: "value", value: {}, hidden: [] });
  for (const value of ["", null, [], 0, false])
    expect(outputState({ ...lookup, output: { value } })).toEqual({ kind: "value", value, hidden: [] });
});

test("a value hidden whole, one not recorded and no output each have a state and a label of their own", () => {
  const read = call(corrected, "succeeded", "read");
  expect([inputState(read), outputState(read)]).toEqual([{ kind: "redacted" }, { kind: "redacted" }]);
  const bare: Call = { ...read };
  delete bare.input;
  delete bare.output;
  expect([inputState(bare), outputState(bare)]).toEqual([{ kind: "absent" }, { kind: "absent" }]);
  expect(outputState(call(failedAfterEffect, "failed", "post"))).toEqual({ kind: "none", why: "failed" });
  expect(outputState(call(inProgress, "running", "classify"))).toEqual({ kind: "none", why: "running" });
  expect(outputState(call(inProgress, "interrupted", "classify"))).toEqual({ kind: "none", why: "unfinished" });
  const labels = [
    { kind: "value", value: 1, hidden: [] },
    { kind: "value", value: {}, hidden: [["a"]] },
    { kind: "redacted" },
    { kind: "absent" },
    { kind: "none", why: "failed" },
    { kind: "none", why: "running" },
  ] as const;
  expect(new Set(labels.map(stateLabel)).size).toBe(labels.length);
  expect(stateLabel({ kind: "absent" })).toBe("Not recorded");
});
