import { readFile } from "node:fs/promises";

import { parseDocument, type YAMLError } from "yaml";

import { finite } from "@quasit/catalog";

import { ClientError } from "../server/request.js";

/**
 * The document in the settings file `file`, JSON or YAML, read as the server reads a `--settings` file: string keys,
 * core tags, no aliases and finite numbers. Its shape is left to the server. A failure names the file and its position
 * but quotes none of its content, since an operator may have put a secret in it by mistake. The name is quoted as JSON,
 * so a control in it is escaped and the line stays one line.
 */
export async function settingsFile(file: string): Promise<unknown> {
  const name = JSON.stringify(file);
  const text = await readFile(file, "utf8").catch(() => {
    throw new ClientError(`The settings file ${name} could not be read`);
  });
  const document = parseDocument(text, { stringKeys: true, schema: "core", resolveKnownTags: false });
  const problem = document.errors[0] ?? document.warnings[0];
  if (problem) {
    throw invalidYaml(name, problem);
  }
  const refused = new ClientError(`${name}: Expected JSON-compatible YAML with finite numbers and no alias`);
  let value: unknown;
  try {
    value = document.toJS({ maxAliasCount: 0 });
  } catch {
    throw refused;
  }
  if (!finite(value)) {
    throw refused;
  }
  return value;
}

function invalidYaml(name: string, problem: YAMLError) {
  const position = problem.linePos
    ? ` at line ${String(problem.linePos[0].line)}, column ${String(problem.linePos[0].col)}`
    : "";
  return new ClientError(`${name}: Invalid YAML (${problem.code})${position}`);
}
