import { expect, test } from "vitest";

import { ApiError } from "../../src/api/client.js";
import type { SettingsAnswer } from "../../src/settings/document.js";
import { failedWrite } from "../../src/settings/use-document.js";
import type { ReadOutcome, WorkflowsState, WriteOutcome } from "../../src/settings/workflows-state.js";
import { settingsOf } from "../support/settings.js";

test("a write refused 409 settles only once the document is read again, carrying that read", async () => {
  const held: SettingsAnswer = { version: 1, settings: settingsOf(), problems: [] };
  const again: SettingsAnswer = { ...held, version: 2 };
  const reread = Promise.withResolvers<ReadOutcome>();
  const states: WorkflowsState[] = [];
  const conflict = new ApiError(409, "conflict", "The settings changed");
  let settled: WriteOutcome | undefined;
  const pending = failedWrite(
    conflict,
    update => states.push(update({ answer: held })),
    () => reread.promise,
  );
  void Promise.resolve(pending).then(outcome => {
    settled = outcome;
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(settled).toBeUndefined();
  expect(states).toEqual([{ answer: held, busy: "reading" }]);
  reread.resolve({ answer: again });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(settled).toEqual({ error: conflict, reread: { answer: again } });
});
