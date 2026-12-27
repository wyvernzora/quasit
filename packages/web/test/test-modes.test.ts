import { expect, test } from "vitest";

import type { CallPath } from "../src/call-paths.js";
import { isKeptTest, storedValue } from "../src/stored.js";
import {
  blockedBy,
  keptAnswers,
  modeChoices,
  modeCounts,
  modeOf,
  type Modes,
  fromKept,
  rowIndex,
  rowText,
  type TestMode,
} from "../src/test-modes.js";

import { rowsOf } from "./task-code-fixtures.js";

const rows = rowsOf("helpdesk/triage");
const modesOf = (entries: Record<string, TestMode> = {}): Modes => new Map(Object.entries(entries));
const row = (key: string, from: readonly CallPath[] = rows) => {
  const found = from.find(each => each.key === key);
  if (!found) throw new Error("No row " + key);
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
  expect(rowText(row("helpdesk/route › helpdesk/classify"), rowIndex(rows), modes)).toEqual({
    text: "Not reached: route is mocked.",
  });
  const loops = rowsOf("helpdesk/escalate");
  const deep = row("loops/ping › loops/pong › loops/ping", loops);
  expect(blockedBy(deep, rowIndex(loops), modesOf({ "loops/ping": "mocked" }))?.key).toBe("loops/ping");
});

test("each row says in the design's words what its mode does", () => {
  const text = (key: string, modes: Modes = modesOf()) => rowText(row(key), rowIndex(rows), modes);
  expect(text("helpdesk/classify")).toEqual({ text: "Runs the prompt with the model." });
  expect(text("helpdesk/route")).toEqual({ text: "Runs the code in the version in view." });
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
  expect(rowText(row("loops/ping › loops/pong › loops/ping", loops), rowIndex(loops), modesOf())).toEqual({
    text: "Calls back into a task already above it.",
  });
});

test("the counts take the rows the run reaches, a row under a mocked task in none", () => {
  expect(modeCounts(rows, modesOf())).toEqual({ live: 3, mocked: 0, refused: 3 });
  expect(modeCounts(rows, modesOf({ "helpdesk/route": "mocked", "kv/get": "live" }))).toEqual({
    live: 2,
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
