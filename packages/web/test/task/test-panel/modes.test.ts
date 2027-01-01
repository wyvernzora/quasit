import { expect, test } from "vitest";

import { type CallPath } from "../../../src/task/test-panel/call-paths.js";
import {
  blockedBy,
  modeChoices,
  modeCounts,
  modeOf,
  type Modes,
  rowIndex,
  rowText,
  type TestMode,
} from "../../../src/task/test-panel/modes.js";
import { fromKept, keptAnswers } from "../../../src/task/test-panel/kept.js";
import { chainRows, rowsOf } from "../../support/task-code.js";

const rows = rowsOf("helpdesk/triage");
const modesOf = (entries: Record<string, TestMode> = {}): Modes => new Map(Object.entries(entries));
const row = (key: string, from: readonly CallPath[] = rows) => {
  const found = from.find(each => each.key === key);
  if (!found) {
    throw new Error("No row " + key);
  }
  return found;
};

test("a task runs and a tool is refused until a mode is chosen; a task cannot be refused", () => {
  expect(modeOf(row("helpdesk/route"), modesOf())).toBe("live");
  expect(modeOf(row("kv/get"), modesOf())).toBe("refused");
  expect(modeChoices(row("helpdesk/route"))).toEqual(["live", "mocked"]);
  expect(modeChoices(row("kv/get"))).toEqual(["live", "mocked", "refused"]);
});

test("every row of one target shares its mode, as the server sets a mode per target", () => {
  const modes = modesOf({ "helpdesk/classify": "mocked" });
  expect(modeOf(row("helpdesk/classify"), modes)).toBe("mocked");
  expect(modeOf(row("helpdesk/route › helpdesk/classify"), modes)).toBe("mocked");
});

test("a row under a task that does not run is not reached, and says which task stops it", () => {
  const modes = modesOf({ "helpdesk/route": "mocked" });
  expect(blockedBy(row("helpdesk/route › helpdesk/classify"), rowIndex(rows), modes)?.key).toBe("helpdesk/route");
  expect(blockedBy(row("helpdesk/route › helpdesk/classify"), rowIndex(rows), modesOf())).toBeUndefined();
  expect(rowText(row("helpdesk/route › helpdesk/classify"), { index: rowIndex(rows), modes })).toEqual({
    text: "Not reached: route is mocked.",
  });
  const loops = rowsOf("helpdesk/escalate");
  const deep = row("loops/ping › loops/pong › loops/ping", loops);
  expect(blockedBy(deep, rowIndex(loops), modesOf({ "loops/ping": "mocked" }))?.key).toBe("loops/ping");
});

test("a reload keeps only the answers of mocked targets, which come back mocked; live targets come back as defaults", () => {
  const modes = modesOf({ "kv/get": "mocked", "kv/set": "live", "helpdesk/route": "live" });
  // crm/update_contact was mocked, then refused; helpdesk/classify has an answer but no mode chosen.
  const kept = keptAnswers(
    new Map([
      ["kv/get", '{"found":false}'],
      ["kv/set", "{}"],
      ["crm/update_contact", "{}"],
      ["helpdesk/classify", "{}"],
    ]),
    new Map([...modes, ["crm/update_contact", "refused"]]),
  );
  expect(kept).toEqual({ "kv/get": '{"found":false}' });
  const after = fromKept(kept).modes;
  expect([...after]).toEqual([["kv/get", "mocked"]]);
  expect(modeOf(row("kv/set"), after)).toBe("refused");
  expect(modeOf(row("helpdesk/route"), after)).toBe("live");
});

test("a target can be pinned only when its run recorded an answer, between Live and Mocked", () => {
  expect(modeChoices(row("helpdesk/route"), true)).toEqual(["live", "pinned", "mocked"]);
  expect(modeChoices(row("kv/get"), true)).toEqual(["live", "pinned", "mocked", "refused"]);
  expect(modeChoices(row("kv/get"), false)).toEqual(["live", "mocked", "refused"]);
});

// helpdesk/route pinned to one fixed answer, which it gives for any input.
const fixedRoute = new Map([["helpdesk/route", [{ output: { group: "billing" } }]]]);

test("a pinned row says what it answers, and the rows under a task pinned to one answer are not reached", () => {
  const modes = modesOf({ "helpdesk/route": "pinned" });
  const index = rowIndex(rows);
  expect(
    rowText(row("helpdesk/route"), { index, modes, pinned: 'Answers group: "billing", recorded in 7f3a9c2e.' }),
  ).toEqual({
    text: 'Answers group: "billing", recorded in 7f3a9c2e.',
  });
  const under = row("helpdesk/route › helpdesk/classify");
  expect(blockedBy(under, index, modes, fixedRoute)?.key).toBe("helpdesk/route");
  expect(rowText(under, { index, modes, pins: fixedRoute })).toEqual({ text: "Not reached: route is pinned." });
});

test("a task pinned by input runs for any other, so the rows under it are reached; pinned to one answer, they are not", () => {
  const modes = modesOf({ "chain/mid": "pinned", "chain/leaf": "mocked" });
  const index = rowIndex(chainRows);
  const leaf = row("chain/mid › chain/leaf", chainRows);
  const byInput = new Map([
    [
      "chain/mid",
      [
        { input: { a: 1 }, output: {} },
        { input: { a: 2 }, output: {} },
      ],
    ],
  ]);
  expect(blockedBy(leaf, index, modes, byInput)).toBeUndefined();
  expect(rowText(leaf, { index, modes, pins: byInput })).toEqual({ text: "Answers what you write:" });
  expect(modeCounts(chainRows, modes, byInput)).toEqual({ live: 0, pinned: 1, mocked: 1, refused: 0 });
  const fixed = new Map([["chain/mid", [{ output: {} }]]]);
  expect(blockedBy(leaf, index, modes, fixed)?.key).toBe("chain/mid");
  expect(rowText(leaf, { index, modes, pins: fixed })).toEqual({ text: "Not reached: mid is pinned." });
  expect(modeCounts(chainRows, modes, fixed)).toEqual({ live: 0, pinned: 1, mocked: 0, refused: 0 });
});
