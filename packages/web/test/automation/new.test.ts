import { expect, onTestFinished, test, vi } from "vitest";

import { markup, textOf } from "../support/markup.js";
import { draftServer, savedTask } from "../support/saved-draft.js";

test("a task that is only in the draft is named where a new automation was to start it", async () => {
  draftServer(savedTask());
  vi.stubGlobal("document", { visibilityState: "visible" });
  const { draft } = await import("../../src/saved/members.js");
  const { Unpublished } = await import("../../src/automation/new.js");
  onTestFinished(draft.subscribe(() => undefined));
  await vi.waitFor(() => {
    expect(draft.snapshot().value).toBeDefined();
  });
  expect(textOf(markup(Unpublished, { address: "t1" }))).toContain("There is no published task ops/route,");
});
