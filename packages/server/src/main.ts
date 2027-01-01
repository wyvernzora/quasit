#!/usr/bin/env node
import { setTimeout } from "node:timers/promises";

import { checkCommand, listCommand, publishCommand, runCommand, settingsCommand, testCommand } from "@quasit/client";

/** The commands of the client, by the first argument. Anything else is the server's, which prints its usage. */
const clientCommands = new Map([
  ["list", listCommand],
  ["check", checkCommand],
  ["run", runCommand],
  ["test", testCommand],
  ["settings", settingsCommand],
  ["publish", publishCommand],
]);

// Taken out of `process.env` once the static imports above have loaded and before the server is loaded, so no child
// process inherits it and no code that reads `process.env` sees it. The process's initial environment still holds it:
// on Linux, code in this process and other processes of its user can read it through /proc/<pid>/environ.
const encryptionKey = process.env.QUASIT_ENCRYPTION_KEY;
delete process.env.QUASIT_ENCRYPTION_KEY;

const args = process.argv.slice(2);
const client = clientCommands.get(args[0] ?? "");

/** A client command prints its answer once, so a reader that goes away before it has all of it fails the command. */
async function runClient(command: (args: readonly string[]) => Promise<number>) {
  // A pipe's write usually fails after the command has resolved, so the failure replaces its status then. A command
  // that prints line by line goes on writing, and every later write fails too, so each failure is handled and the
  // line is printed once.
  let failed = false;
  process.stdout.on("error", () => {
    process.exitCode = 1;
    if (!failed) {
      console.error("The answer could not be written to stdout");
    }
    failed = true;
  });
  const status = await command(args.slice(1));
  process.exitCode ??= status;
}

/** End the process once stdout and stderr have what was written to them, or after 2 seconds if a reader is behind. */
async function exitOnceWritten(status: number) {
  const written = [process.stdout, process.stderr].map(stream => {
    // A reader that has gone away has nothing to wait for.
    stream.on("error", () => undefined);
    return new Promise(resolve => stream.write("", resolve));
  });
  await Promise.race([Promise.all(written), setTimeout(2000)]);
  process.exit(status);
}

/** The server is loaded only to serve, so a client command does not pay for the inference driver. */
async function runServer() {
  const authPath = process.env.QUASIT_AUTH_PATH;
  // A reader that goes away fails later writes. The command drops those lines and keeps draining.
  process.stdout.on("error", () => undefined);
  try {
    const [{ createInferenceDriver }, { serveCommand }] = await Promise.all([
      import("@quasit/driver-inference"),
      import("./serve/command.js"),
    ]);
    process.exitCode = await serveCommand(args, {
      env: process.env,
      encryptionKey,
      signals: process,
      exit: status => void exitOnceWritten(status),
      inference: options => createInferenceDriver({ ...options, ...(authPath && { authPath }) }),
    });
  } catch {
    // The failure may quote foreign text, so only a fixed line is printed.
    console.error("The server failed");
    process.exitCode = 1;
  }
}

await (client ? runClient(client) : runServer());
