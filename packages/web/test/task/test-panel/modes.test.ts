import { expect, test } from "vitest";

import type { CallPath } from "../../../src/task/test-panel/call-paths.js";
import { fromKept, keptAnswers } from "../../../src/task/test-panel/kept.js";
import { blockedBy, modeChoices, modeCounts, modeOf, rowIndex, rowText } from "../../../src/task/test-panel/modes.js";
import type { TestMode } from "../../../src/task/test-panel/modes.js";
import { byTarget, chainRows, entry, idOf, knownOf, rowsOf } from "../../support/task-code.js";

const rows = rowsOf("helpdesk/triage");
const modesOf = (entries: Record<string, TestMode> = {}) => byTarget(entries);
const row = (path: string, from: readonly CallPath[] = rows) =>
  from.find(each => each.path === path) ?? expect.fail("No row " + path);

test("a task runs and a tool is refused until a mode is chosen; a task cannot be refused", () => {
  expect(modeOf(row("helpdesk/route"), modesOf())).toBe("live");
  expect(modeOf(row("kv/get"), modesOf())).toBe("refused");
  expect(modeChoices(row("helpdesk/route"))).toEqual(["live", "mocked"]);
  expect(modeChoices(row("kv/get"), true)).toEqual(["live", "pinned", "mocked", "refused"]);
});

test("a row under a task that does not run is not reached, and says which task stops it", () => {
  const under = row("helpdesk/route › helpdesk/classify");
  const modes = modesOf({ "helpdesk/route": "mocked" });
  expect(blockedBy(under, rowIndex(rows), modesOf())).toBeUndefined();
  expect(rowText(under, { index: rowIndex(rows), modes })).toEqual({ text: "Not reached: helpdesk/route is mocked." });
});

test("a live tool says what it does for real, which one of the server's own does not", () => {
  const live = modesOf({ "kv/set": "live", "crm/update_contact": "live", "crm/find_contact": "live" });
  const texts = ["kv/set", "crm/update_contact", "crm/find_contact"].map(path =>
    rowText(row(path), { index: rowIndex(rows), modes: live }),
  );
  expect(texts).toEqual([
    { text: "Live: uses storage of this test alone, which starts empty." },
    { text: "Live: this changes crm for real.", warn: true },
    { text: "Live: reads crm." },
  ]);
});

test("a tool that is refused says what its call comes to, and what does not exist says nothing of what it does", () => {
  expect(rowText(row("kv/get"), { index: rowIndex(rows), modes: modesOf() }).text).toBe(
    "Refused. The call fails if the run makes it.",
  );
  const names = ["crm/update_contact", "helpdesk/gone"];
  const caller = entry("caller", "typescript", names);
  const linked = { tasks: new Map([[caller.taskId, caller]]), connections: [], builtins: [] };
  const missing = rowsOf("caller", knownOf([caller], { linked }), caller);
  const live = modesOf({ "crm/update_contact": "live" });
  expect(missing.map(each => [each.path, rowText(each, { index: rowIndex(missing), modes: live })])).toEqual(
    ["update_contact of connection crm-id", "task id of helpdesk/gone"].map(name => [name, { text: "" }]),
  );
});

test("a reload keeps only the answers of mocked targets, which come back mocked; live targets come back as defaults", () => {
  const modes = modesOf({ "kv/get": "mocked", "crm/update_contact": "live", "kv/set": "refused" });
  const mocks = byTarget({ "kv/get": '{"found":false}', "crm/update_contact": "{}", "kv/set": "{}" });
  const after = fromKept(keptAnswers(mocks, modes));
  expect([...after.mocks]).toEqual([[idOf("kv/get"), '{"found":false}']]);
  expect([...after.modes]).toEqual([[idOf("kv/get"), "mocked"]]);
});

test("a task pinned by input runs for any other, so the rows under it are reached; pinned to one answer, they are not", () => {
  const modes = modesOf({ "chain/mid": "pinned", "chain/leaf": "mocked" });
  const byInput = byTarget({
    "chain/mid": { answers: [{ input: { a: 1 }, output: {} }], unanswered: 1 },
  });
  expect(modeCounts(chainRows, modes, byInput)).toEqual({ live: 0, pinned: 1, mocked: 1, refused: 0 });
  const fixed = byTarget({ "chain/mid": { answers: [{ output: {} }], unanswered: 0 } });
  expect(modeCounts(chainRows, modes, fixed)).toEqual({ live: 0, pinned: 1, mocked: 0, refused: 0 });
});
