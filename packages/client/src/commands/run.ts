import { parseArgs } from "node:util";

import { checkCaseName, taskDirectory } from "../cases/files.js";
import { checkoutOverlay } from "../checkout/overlay.js";
import { printable } from "../json/printable.js";
import { startRun, waitForRun } from "../runs/answer.js";
import { testRun, type RunFlags } from "../runs/request.js";
import { saveCase } from "../cases/saved.js";
import { ClientError } from "../server/request.js";

import { defaultServer } from "./list.js";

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

/**
 * Handle the `run` arguments that follow the executable's command: start a test run, print its ID to `error`, wait for
 * it to end and print the run with its trace as indented JSON. Resolves with 0 when the run succeeded and 1 otherwise,
 * or prints one line to `error`, nothing to `log`, and resolves with 1.
 */
export async function runCommand(
  args: readonly string[],
  output: Pick<Console, "log" | "error"> = console,
): Promise<number> {
  let values: RunFlags;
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
    const run = await testRun(task, values, workspace);
    const overlay = await checkoutOverlay(values.server, workspace, line => {
      output.error(printable(line));
    });
    const runId = await startRun(values.server, { ...run, ...(overlay && { overlay }) });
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
