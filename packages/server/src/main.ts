#!/usr/bin/env node
import { setTimeout } from "node:timers/promises";

// Taken out of `process.env` before the server is loaded, so no child process inherits it and no code that reads
// `process.env` sees it. The process's initial environment still holds it: on Linux, code in this process and other
// processes of its user can read it through /proc/<pid>/environ.
const encryptionKey = process.env.QUASIT_ENCRYPTION_KEY;
delete process.env.QUASIT_ENCRYPTION_KEY;

const args = process.argv.slice(2);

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

await runServer();
