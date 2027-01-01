import { expect, test } from "vitest";

import { RunStatus } from "../../src/runs/status-mark.js";
import { filterStatuses, isOngoing, statusLook } from "../../src/runs/status.js";
import { markup, textOf } from "../support/markup.js";

test("each status of a saved run has its word and its mark, and four of them can still change", () => {
  const shown = filterStatuses.map(status => {
    const html = markup(RunStatus, { status });
    return [status, textOf(html).trim(), statusLook(status).icon, isOngoing(status)];
  });
  expect(shown).toEqual([
    ["failed", "Failed", "failed", false],
    ["running", "Running", "running", true],
    ["succeeded", "Succeeded", "ok", false],
    ["interrupted", "Interrupted", "stopped", false],
    ["cancelled", "Cancelled", "stopped", false],
    ["queued", "Queued", "clock", true],
    ["skipped", "Skipped", "refused", false],
    ["stopping", "Stopping", "stopped", true],
    ["blocked", "Blocked", "broken", true],
  ]);
});
