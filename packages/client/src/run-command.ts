import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import type { Case } from "./case-file.js";
import { casePath, checkCaseName, readCaseFile, taskDirectory } from "./case-files.js";
import { defaultServer } from "./list-command.js";
import { printable } from "./printable.js";
import { startRun, waitForRun } from "./run-answer.js";
import { saveCase } from "./saved-case.js";
import { ClientError, isObject } from "./server-request.js";

export const runUsage =
  "Usage: quasit run <task> [--server <url>] [--workspace <dir>] [--input <json> | --input-file <path>] " +
  "[--case <name>] [--live <target>]... [--save-case <name>]";

const options = {
  server: { type: "string", default: defaultServer },
  workspace: { type: "string" },
  input: { type: "string" },
  "input-file": { type: "string" },
  case: { type: "string" },
  live: { type: "string", multiple: true },
  "save-case": { type: "string" },
} as const;

interface Values {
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
  if (!isObject(value)) throw new ClientError(from + " is not a JSON object");
  return value;
}

/** The test run the flags ask for: the case's input, live targets and answers, with the flags over them. */
async function testRun(task: string, values: Values, workspace: string) {
  const base: Case = values.case
    ? await readCaseFile(casePath(await taskDirectory(workspace, task), values.case))
    : { input: {}, live: [], answers: {} };
  const file = values["input-file"];
  const input =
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

/**
 * Handle the `run` arguments that follow the executable's command: start a test run, print its ID to `error`, wait for
 * it to end and print the run with its trace as indented JSON. Resolves with 0 when the run succeeded and 1 otherwise,
 * or prints one line to `error`, nothing to `log`, and resolves with 1.
 */
export async function runCommand(
  args: readonly string[],
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  let values: Values;
  let task: string;
  try {
    const parsed = parseArgs({ args: [...args], options, strict: true, allowPositionals: true });
    ({ values } = parsed);
    if (parsed.positionals.length !== 1 || (values.input !== undefined && values["input-file"] !== undefined))
      throw new Error("Usage");
    task = parsed.positionals[0] ?? "";
  } catch {
    output.error(runUsage);
    return 1;
  }
  try {
    const workspace = values.workspace ?? process.cwd();
    const save = values["save-case"];
    // Where the case goes is settled before the run, so a run is not spent on a case that cannot be saved.
    if (save !== undefined) checkCaseName(save);
    const directory = save === undefined ? undefined : await taskDirectory(workspace, task);
    const runId = await startRun(values.server, await testRun(task, values, workspace));
    output.error("Started the run " + runId);
    const answer = await waitForRun(values.server, runId);
    output.log(printable(JSON.stringify(answer, null, 2)));
    if (directory !== undefined && save !== undefined) await saveCase(answer, directory, save, output);
    return answer.run.status === "succeeded" ? 0 : 1;
  } catch (error) {
    output.error(error instanceof ClientError ? printable(error.message) : "The run failed");
    return 1;
  }
}
