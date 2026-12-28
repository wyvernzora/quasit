import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "vitest";

import { call } from "./api-workspace.js";

export interface Diagnostic {
  file: string;
  line?: number;
  column?: number;
  code: string;
  message: string;
}

export interface Reference {
  file: string;
  alias: string;
  line: number;
  column: number;
}

export interface Checked {
  ok: boolean;
  diagnostics: Diagnostic[];
  unreachable: string[];
  unusable: string[];
  unverified: { file: string; alias: string; target: string }[];
  references: Reference[];
  unreferenced: { file: string; alias: string }[];
  types: Record<string, string>;
  commit?: string;
}

/** The answer of `POST /check` with `body`, which must be `200`. */
export async function checked(port: number, body: object = {}) {
  const got = await call(port, "POST", "/check", JSON.stringify(body));
  expect(got.status, got.text).toBe(200);
  return got.json as Checked;
}

/** Where `token` first occurs in `text`, after the first `after` if given, as a line and a column counted from 1. */
export function at(text: string, token: string, after = "") {
  const offset = text.indexOf(token, text.indexOf(after) + after.length);
  if (offset < 0 || !text.includes(after)) {
    throw new Error(`No ${token} in the fixture`);
  }
  const before = text.slice(0, offset).split("\n");
  return { line: before.length, column: (before.at(-1) ?? "").length + 1 };
}

export const object = (properties: string, required = "") =>
  `{ type: object, properties: { ${properties} }, ${required ? `required: [${required}], ` : ""}additionalProperties: false }`;

/** A manifest of a TypeScript task, with `tools` as YAML lines under `tools:`. */
export function manifest(input: string, output: string, tools = "") {
  return `description: A task\ndriver: typescript\ninput: ${input}\noutput: ${output}\n${tools ? "tools:\n" + tools : ""}`;
}

/** A `tools` entry binding `alias` to `target`, with further YAML lines at its indentation. */
export const binding = (alias: string, target: string, ...lines: string[]) =>
  `  - alias: ${alias}\n    target: ${target}\n` + lines.map(line => "    " + line + "\n").join("");

export const imports = 'import type { Input, Output, Context } from "./types.js";\n';

/** Every file under `root`, by path, with a digest of its bytes, so that a test can tell that nothing was written. */
export async function contents(root: string) {
  const found: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) {
      continue;
    }
    const path = join(entry.parentPath, entry.name);
    found[path] = createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
  }
  return found;
}
