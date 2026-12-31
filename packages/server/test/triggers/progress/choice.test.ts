import { expect, test } from "vitest";

import { chooseProgress, type Observation, stillCurrent } from "../../../src/triggers/progress/choice.js";
import {
  helperChanged,
  observe,
  requirements,
  saved,
  stream,
  triggerProgress,
} from "../../support/trigger-progress.js";

const keep = (observed: Observation) => ({
  choice: "keep" as const,
  observed,
  authorized: true,
  attestedCompatible: true,
});

const clear = (observed: Observation) => ({ choice: "clear" as const, observed });

test("a new activation changes what a poll was reserved under", () => {
  const now = triggerProgress(stream);
  expect(stillCurrent(observe(now), { ...now, currentStream: { ...stream } })).toBe(true);
  expect(stillCurrent(observe(now), { ...now, live: "live-3" })).toBe(false);
});

test.each(requirements)("the choices about a changed %s follow its need of a %s", (field, requires) => {
  const current = { ...stream, [field]: "other" };
  const now = triggerProgress(current);
  expect(chooseProgress(keep(observe(now)), now)).toEqual(
    requires === "clear"
      ? { kind: "refused", reason: "clear required" }
      : { kind: "chosen", progress: { stream: current, revision: 8n, cursor: 500 } },
  );
  expect(chooseProgress(clear(observe(now)), now)).toEqual({
    kind: "chosen",
    progress: { stream: current, revision: 8n },
  });
});

test("keeping a null cursor keeps it", () => {
  const now = triggerProgress(helperChanged, { ...saved, cursor: null });
  expect(chooseProgress(keep(observe(now)), now)).toEqual({
    kind: "chosen",
    progress: { stream: helperChanged, revision: 8n, cursor: null },
  });
});

test("an account that could not be verified blocks every choice", () => {
  const now = triggerProgress({ ...stream, account: undefined });
  const unproven = { kind: "refused", reason: "unproven" };
  expect(chooseProgress(keep(observe(now)), now)).toEqual(unproven);
  expect(chooseProgress(clear(observe(now)), now)).toEqual(unproven);
});

test("a stream that was never proven can be left by a clear", () => {
  const now = triggerProgress(stream, { ...saved, stream: { ...stream, account: undefined } });
  expect(chooseProgress(clear(observe(now)), now)).toEqual({ kind: "chosen", progress: { stream, revision: 8n } });
});

test.each<[string, Partial<Observation>]>([
  ["activation", { live: "live-1" }],
  ["action generation", { actionGeneration: 2n }],
  ["cursor revision", { cursorRevision: 6n }],
  ["saved stream", { savedStream: helperChanged }],
  ["current stream", { currentStream: stream }],
])("a choice made about another %s is stale", (_, difference) => {
  const now = triggerProgress(helperChanged);
  const observed = { ...observe(now), ...difference };
  const stale = { kind: "refused", reason: "stale" };
  expect(chooseProgress(keep(observed), now)).toEqual(stale);
  expect(chooseProgress(clear(observed), now)).toEqual(stale);
});

test("keeping the cursor of a changed source needs authorization and an attestation", () => {
  const now = triggerProgress(helperChanged);
  const confirmation = keep(observe(now));
  expect(chooseProgress({ ...confirmation, authorized: false }, now)).toEqual({
    kind: "refused",
    reason: "unauthorized",
  });
  expect(chooseProgress({ ...confirmation, attestedCompatible: false }, now)).toEqual({
    kind: "refused",
    reason: "unattested",
  });
});

test("keeping the cursor of an unchanged source needs authorization", () => {
  const now = triggerProgress(stream);
  expect(chooseProgress({ ...keep(observe(now)), authorized: false }, now)).toEqual({
    kind: "refused",
    reason: "unauthorized",
  });
});
