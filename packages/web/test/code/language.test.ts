import { javascriptLanguage, typescriptLanguage } from "@codemirror/lang-javascript";
import { yamlLanguage } from "@codemirror/lang-yaml";
import { expect, test } from "vitest";

import { language } from "../../src/code/language.js";

test("a file's language follows its extension, and any other file is plain", () => {
  expect(language("task.ts")).toHaveProperty("language", typescriptLanguage);
  expect(language("a.js")).toHaveProperty("language", javascriptLanguage);
  expect(language("cases/a.json")).toHaveProperty("language", javascriptLanguage);
  expect(language("task.yaml")).toHaveProperty("language", yamlLanguage);
  expect(language("b.yml")).toHaveProperty("language", yamlLanguage);
  expect(language("task.md")).toHaveProperty("language.name", "markdown");
  expect(["notes.txt", "Makefile", "a.toString"].map(language)).toEqual([[], [], []]);
});
