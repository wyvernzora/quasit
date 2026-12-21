#!/usr/bin/env node
import { createInferenceDriver } from "@quasit/driver-inference";

import { serveCommand } from "./serve-command.js";

const authPath = process.env.QUASIT_AUTH_PATH;
// A reader that goes away fails later writes. The command drops those lines and keeps draining.
process.stdout.on("error", () => undefined);
try {
  process.exitCode = await serveCommand(process.argv.slice(2), {
    env: process.env,
    signals: process,
    inference: options => createInferenceDriver({ ...options, ...(authPath && { authPath }) }),
  });
} catch {
  // The failure may quote foreign text, so only a fixed line is printed.
  console.error("The server failed");
  process.exitCode = 1;
}
