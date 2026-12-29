import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { onTestFinished } from "vitest";

import { asAdmin } from "../../../../store-postgres/test/admin.ts";

import type { Command } from "./process.ts";

const entry = fileURLToPath(new URL("./process.ts", import.meta.url));

/**
 * Start a process that can open a durable worker, with this one's environment, less the SDK's variables, and the
 * variables given. When the test finishes it is killed, and the database it opened, if it still has it, is dropped.
 * `ask` resolves with what the process answers to one command, or rejects with its failure.
 */
export function durableProcess(variables: Record<string, string | undefined> = {}) {
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith("DBOS"));
  const child = fork(entry, { env: { ...Object.fromEntries(inherited), ...variables } });
  let opened: string | undefined;
  const kill = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
  };
  onTestFinished(async () => {
    await kill();
    if (opened) {
      await asAdmin(`DROP DATABASE ${opened} WITH (FORCE)`);
    }
  });
  const exited = once(child, "exit").then(([code]) => {
    throw new Error(`The process ended with ${String(code)} before it answered`);
  });
  exited.catch(() => undefined);
  const ask = async (command: Command, argument = "") => {
    const answered = once(child, "message");
    child.send({ command, argument });
    const [answer] = (await Promise.race([answered, exited])) as [{ result?: unknown; error?: string }];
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
  return { ask, kill };
}
