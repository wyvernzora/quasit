import { readFile } from "node:fs/promises";

import { type Case, finite } from "@quasit/catalog";

import { casePath, readCaseFile, taskDirectory } from "../cases/files.js";
import { ClientError, isObject } from "../server/request.js";

export interface RunFlags {
  readonly server: string;
  readonly workspace?: string;
  readonly input?: string;
  readonly "input-file"?: string;
  readonly case?: string;
  readonly live?: string[];
  readonly "save-case"?: string;
}

function inputObject(text: string, from: string) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  if (!isObject(value)) {
    throw new ClientError(from + " is not a JSON object");
  }
  if (!finite(value)) {
    throw new ClientError(from + " holds a number too large to be finite");
  }
  return value;
}

/** The test run the flags ask for: the case's input, live targets and answers, with the flags over them. */
export async function testRun(task: string, values: RunFlags, workspace: string) {
  const base: Case =
    values.case !== undefined
      ? await readCaseFile(casePath(await taskDirectory(workspace, task), values.case))
      : { input: {}, live: [], answers: {} };
  const file = values["input-file"];
  const input: Record<string, unknown> =
    values.input !== undefined
      ? inputObject(values.input, "--input")
      : file !== undefined
        ? inputObject(
            await readFile(file, "utf8").catch(() => {
              throw new ClientError(file + " could not be read");
            }),
            file,
          )
        : base.input;
  const live = [...base.live, ...(values.live ?? [])];
  const { answers } = base;
  const test = { ...(live.length > 0 && { live }), ...(Object.keys(answers).length > 0 && { answers }) };
  return { task, input, test };
}
