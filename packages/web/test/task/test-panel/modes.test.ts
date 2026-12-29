import { expect, test } from "vitest";

import { type CallPath, callPaths } from "../../../src/task/test-panel/call-paths.js";
import { isKeptTest, storedValue } from "../../../src/reads/stored.js";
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

test("each row says in the design's words what its mode does", () => {
  const text = (key: string, modes: Modes = modesOf()) => rowText(row(key), { index: rowIndex(rows), modes });
  expect(text("helpdesk/classify")).toEqual({ text: "Runs the prompt with the model." });
  expect(text("helpdesk/route")).toEqual({ text: "Runs the task’s code." });
  expect(text("kv/get")).toEqual({ text: "Refused. The run stops if it makes this call." });
  expect(text("kv/get", modesOf({ "kv/get": "live" }))).toEqual({ text: "Live: reads built-in storage." });
  expect(text("kv/set", modesOf({ "kv/set": "live" }))).toEqual({
    text: "Live: this changes built-in storage for real.",
    warn: true,
  });
  expect(text("crm/update_contact", modesOf({ "crm/update_contact": "live" }))).toEqual({
    text: "Live: this changes crm for real.",
    warn: true,
  });
  expect(text("kv/get", modesOf({ "kv/get": "mocked" }))).toEqual({ text: "Answers what you write:" });
  const loops = rowsOf("helpdesk/escalate");
  expect(
    rowText(row("loops/ping › loops/pong › loops/ping", loops), { index: rowIndex(loops), modes: modesOf() }),
  ).toEqual({
    text: "Calls back into a task already above it.",
  });
});

test("a task that does not load says nothing of what running it does, and its other modes what they do", () => {
  const broken = { name: "ops/sort", description: "Invalid YAML", path: "tasks/ops/sort", tools: [] };
  const caller = { ...broken, driver: "typescript", tools: [{ alias: "sort", target: "ops/sort" }] };
  const [sort] = callPaths({ ...caller, name: "ops/run" }, [broken], undefined, []).rows;
  const text = (modes: Modes) => sort && rowText(sort, { index: rowIndex([sort]), modes });
  expect(text(modesOf())).toEqual({ text: "" });
  expect(text(modesOf({ "ops/sort": "mocked" }))).toEqual({ text: "Answers what you write:" });
});

test("the counts take the rows the run reaches, a row under a mocked task in none", () => {
  expect(modeCounts(rows, modesOf())).toEqual({ live: 3, pinned: 0, mocked: 0, refused: 3 });
  expect(modeCounts(rows, modesOf({ "helpdesk/route": "mocked", "kv/get": "live" }))).toEqual({
    live: 2,
    pinned: 0,
    mocked: 1,
    refused: 2,
  });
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

test("the kept answers of targets named as members of every object read back as their own", () => {
  const mocks = new Map([
    ["__proto__", '{"a":1}'],
    ["constructor", '{"b":2}'],
  ]);
  const modes = modesOf(Object.fromEntries([...mocks.keys()].map(target => [target, "mocked"])));
  const text = JSON.stringify({ input: "{}", answers: keptAnswers(mocks, modes) });
  const back = fromKept(storedValue(text, { input: "{}", answers: {} }, isKeptTest).answers);
  expect([...back.mocks]).toEqual([...mocks]);
  expect([...back.modes]).toEqual([
    ["__proto__", "mocked"],
    ["constructor", "mocked"],
  ]);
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

test("the counts take pinned rows the run reaches, and none under a task pinned to one answer", () => {
  expect(modeCounts(rows, modesOf({ "helpdesk/route": "pinned", "kv/get": "pinned" }), fixedRoute)).toEqual({
    live: 1,
    pinned: 2,
    mocked: 0,
    refused: 2,
  });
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
