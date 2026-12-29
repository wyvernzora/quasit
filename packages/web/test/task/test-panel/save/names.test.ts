import { expect, test } from "vitest";

import { caseFiles, defaultName } from "../../../../src/task/test-panel/save/names.js";

const fileOf = (name: string) => caseFiles([name], () => false)[0];

test("a test's case is called after the task's own name", () => {
  expect(defaultName("helpdesk/triage", 3)).toBe("triage test 3");
});

test("a case's file is the letters and digits of its name, or case when it has none", () => {
  expect(fileOf("  Priority 1: billing ticket (EU)!")).toBe("priority-1-billing-ticket-eu.json");
  expect(["¿?", "日本", "--"].map(fileOf)).toEqual(["case.json", "case.json", "case.json"]);
});

test("a file's name longer than 52 characters is cut after a whole word, a single word where it reaches", () => {
  expect(fileOf("a".repeat(45) + " priority ticket")).toBe("a".repeat(45) + ".json");
  expect(fileOf("a".repeat(51) + " b")).toBe("a".repeat(51) + ".json");
  expect(fileOf("a".repeat(60))).toBe("a".repeat(52) + ".json");
  expect(fileOf("a".repeat(45) + " ticket")).toBe("a".repeat(45) + "-ticket.json");
  // 54 characters, of which 48 are left.
  expect(fileOf("Refund (EU) — customer asked twice, order not shipped!")).toBe(
    "refund-eu-customer-asked-twice-order-not-shipped.json",
  );
});

test("a file that is taken, or that another name of the save has, is numbered on from 2", () => {
  const held = new Set(["late.json", "late-2.json", "vip-3.json"]);
  const names = ["Late", "late!", "VIP", "vip", "vip", "New"];
  expect(caseFiles(names, file => held.has(file))).toEqual([
    "late-3.json",
    "late-4.json",
    "vip.json",
    "vip-2.json",
    "vip-4.json",
    "new.json",
  ]);
});
