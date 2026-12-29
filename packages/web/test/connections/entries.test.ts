import { expect, test } from "vitest";

import type { Tool } from "@quasit/api";

import { readsOnly } from "../../src/connections/entries.js";

const tool = (fields: object): Tool => ({
  name: "t/x",
  kind: "connection",
  driver: "mcp",
  description: "",
  input: {},
  output: {},
  ...fields,
});

test("a tool reads only when its contract says so; any other counts as one that writes", () => {
  expect(readsOnly(tool({ readOnly: true }))).toBe(true);
  expect(readsOnly(tool({}))).toBe(false);
  expect(readsOnly(tool({ readOnly: false }))).toBe(false);
  expect(readsOnly(tool({ readOnly: "true" }))).toBe(false);
  expect(readsOnly(tool({ readOnly: 1 }))).toBe(false);
});
