import { readFile } from "node:fs/promises";

import { codes, QuasitError } from "@quasit/core";

import type { ServerHost } from "../server/host.js";
import { stage } from "../server/stages.js";

import { parseYaml } from "./parse-yaml.js";
import { settingsDocument } from "./document.js";

/**
 * The settings document in the file the host names, checked, or undefined without one. A file is refused unless history
 * is kept in memory, and so is one that cannot be read or breaks a rule, with a message that names the file and the
 * path in it and quotes no value.
 */
export async function settingsFile(host: ServerHost) {
  const file = host.settings;
  if (file === undefined) {
    return undefined;
  }
  if (host.memory !== true) {
    throw new QuasitError(codes.invalid, "--settings needs --memory: a server with a database keeps its own settings");
  }
  const text = await stage(`The settings file ${file} could not be read`, () => readFile(file, "utf8"));
  try {
    return await settingsDocument(parseYaml(text), "");
  } catch (error) {
    throw new QuasitError(codes.invalid, `${file}: ${(error as Error).message}`, { cause: error });
  }
}
