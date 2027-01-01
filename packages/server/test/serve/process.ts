import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { onTestFinished } from "vitest";

export const main = fileURLToPath(new URL("../../dist/main.js", import.meta.url));

/**
 * Start the built server on the workspace with the environment given, or on saved tasks with `args`. `next(msg)` resolves with the first line of that
 * `msg` from now on, `exit()` with the exit status once the process has ended. Any server still running when the test
 * finishes is killed.
 */
export function serveProcess(
  workspace: string,
  env: Record<string, string>,
  args: readonly string[] = ["--workspace", workspace, "--grace-seconds", "0"],
) {
  const child = spawn(process.execPath, [main, "serve", ...args], {
    env: { HOME: workspace, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  onTestFinished(() => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
  });
  const lines: Record<string, unknown>[] = [];
  const output = { stdout: "", stderr: "" };
  const waiting: { msg: string; resolve: (line: Record<string, unknown>) => void }[] = [];
  child.stderr.on("data", (chunk: Buffer) => (output.stderr += chunk.toString()));
  let buffer = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output.stdout += chunk.toString();
    buffer += chunk.toString();
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = JSON.parse(buffer.slice(0, end)) as Record<string, unknown>;
      buffer = buffer.slice(end + 1);
      lines.push(line);
      for (const waiter of waiting.filter(entry => entry.msg === line.msg)) {
        waiting.splice(waiting.indexOf(waiter), 1);
        waiter.resolve(line);
      }
    }
  });
  const exited = once(child, "exit").then(() => child.exitCode);
  /** Fails after `ms`, naming what it waited for and the lines so far. */
  function within<T>(work: Promise<T>, what: string, ms = 5000) {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`No ${what} within ${String(ms)} ms after ${JSON.stringify(lines)}`));
      }, ms);
    });
    return Promise.race([work, late]).finally(() => {
      clearTimeout(timer);
    });
  }
  const next = (msg: string, ms?: number) =>
    within(new Promise<Record<string, unknown>>(resolve => waiting.push({ msg, resolve })), `${msg} line`, ms);
  const exit = (ms?: number) => within(exited, "exit", ms);
  return { child, lines, output, next, exit };
}
