import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { expect, onTestFinished } from "vitest";

import { asAdmin } from "../store/admin.ts";

import type { Answer, Command, Request } from "./process.ts";

const entry = fileURLToPath(new URL("./process.ts", import.meta.url));
const lendJournals = new URL("./lend-journals.ts", import.meta.url).href;

/**
 * Start a process that can open a durable worker, with this one's environment and the variables given. When the test
 * finishes it is killed, and the database it opened, if it still has it, is dropped.
 * `kill` is for a test that ends the process on purpose, and fails if anything else has ended it.
 * `ask` resolves with what the process answers to one command, or rejects with its failure. `ended` resolves once the
 * process has. `output` is what it has
 * written to its console.
 */
export function durableProcess(variables: Record<string, string | undefined> = {}) {
  const execArgv = [...process.execArgv, "--import", lendJournals];
  const child = fork(entry, { env: { ...process.env, ...variables }, execArgv, silent: true });
  const written: string[] = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk: Buffer) => {
      written.push(String(chunk));
      process.stderr.write(chunk);
    });
  }
  let opened: string | undefined;
  const ended = once(child, "exit");
  const kill = async () => {
    const wasAlive = child.exitCode === null && child.signalCode === null && child.kill("SIGKILL");
    const end = (await ended) as unknown[];
    expect({ wasAlive, end }, "how the process that was to be killed ended").toEqual({
      wasAlive: true,
      end: [null, "SIGKILL"],
    });
  };
  onTestFinished(async () => {
    child.kill("SIGKILL");
    await ended;
    if (opened) {
      await asAdmin(`DROP DATABASE ${opened} WITH (FORCE)`);
    }
  });
  const exited = ended.then(([code]) => {
    throw new Error(`The process ended with ${String(code)} before it answered`);
  });
  exited.catch(() => undefined);
  let asked = 0;
  const ask = async (command: Command, argument = "", options?: Request["options"]) => {
    const id = ++asked;
    const { promise, resolve } = Promise.withResolvers<Answer>();
    const listen = (answer: Answer) => {
      if (answer.id === id) {
        child.off("message", listen);
        resolve(answer);
      }
    };
    child.on("message", listen);
    child.send({ id, command, argument, options });
    const answer = await Promise.race([promise, exited]);
    if (answer.error !== undefined) {
      throw new Error(answer.error);
    }
    if (command === "open") {
      opened = argument;
    }
    // A close drops the database, and a second drop would be of a name this process no longer owns.
    if (command === "close") {
      opened = undefined;
    }
    return answer.result;
  };
  /** Let the process do nothing until `resume`, whatever it waits for meanwhile. */
  const pause = () => child.kill("SIGSTOP");
  const resume = () => child.kill("SIGCONT");
  return { ask, kill, pause, resume, ended, output: () => written.join("") };
}
