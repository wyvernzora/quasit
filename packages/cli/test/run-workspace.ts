import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { onTestFinished } from "vitest";

import type { JsonObject } from "@quasit/core";
import { createScriptedRuntime } from "@quasit/driver-inference/scripted";

import { runCommand } from "../src/run/run-command.js";

const main = fileURLToPath(new URL("../dist/main.js", import.meta.url));

export const echo = {
  "tasks/echo/task.yaml":
    "description: Return the input\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n",
  "tasks/echo/task.ts": "export default (input: object) => ({ ...input });\n",
};

/** A temporary workspace holding the given files. It is removed when the test finishes. */
export async function runWorkspace(files: Record<string, string>) {
  const workspace = await mkdtemp(join(tmpdir(), "quasit-run-"));
  onTestFinished(() => rm(workspace, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(workspace, path)), { recursive: true });
    await writeFile(join(workspace, path), content);
  }
  return workspace;
}

interface Options {
  env?: Record<string, string>;
  stdin?: string;
  signal?: AbortSignal;
  steps?: { name: string; arguments: JsonObject }[];
}

/** Run the command in this process with the scripted inference runtime. */
export async function runIn(workspace: string, args: string[], { env = {}, stdin = "", signal, steps }: Options = {}) {
  const lines: string[] = [];
  const errors: string[] = [];
  const models: string[][] = [];
  const code = await runCommand(["run", ...args], {
    workspace,
    env,
    stdin: Readable.from([stdin]),
    ...(signal && { signal }),
    output: { log: (line: string) => lines.push(line), error: (line: string) => errors.push(line) },
    inference: names => {
      models.push([...names]);
      return createScriptedRuntime(steps ?? []);
    },
  });
  return { code, lines, errors, models };
}

/** Run the built executable in a new process. A failure resolves with its exit status. */
export function cli(cwd: string, args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
    execFile(
      process.execPath,
      [main, ...args],
      { cwd, env: { HOME: cwd, ...env }, timeout: 30000 },
      (error, stdout, stderr) => {
        resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
      },
    );
  });
}

/** Every file the workspace's history holds, concatenated. */
export async function historyText(workspace: string) {
  const root = join(workspace, "history");
  const files = await readdir(root, { recursive: true, withFileTypes: true });
  const texts = await Promise.all(files.filter(f => f.isFile()).map(f => readFile(join(f.parentPath, f.name), "utf8")));
  return texts.join("\n");
}
