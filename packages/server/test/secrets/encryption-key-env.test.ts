import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { expect, onTestFinished, test } from "vitest";

import { echo, serverWorkspace } from "../support/server-workspace.js";

const main = fileURLToPath(new URL("../../dist/main.js", import.meta.url));

/**
 * Loaded before the server, it says whether the variable reached the process, and on SIGUSR2 whether the process still
 * holds it.
 */
const probe = `const held = () => Object.hasOwn(process.env, "QUASIT_ENCRYPTION_KEY");
const before = held();
process.on("SIGUSR2", () => process.stderr.write(JSON.stringify({ before, after: held() }) + "\\n"));
`;

test("the executable takes the key out of its environment before it starts serving", async () => {
  const workspace = await serverWorkspace(echo);
  const preload = join(workspace, "probe.mjs");
  await writeFile(preload, probe);
  const env = { HOME: workspace, QUASIT_ENCRYPTION_KEY: randomBytes(32).toString("base64") };
  const args = ["--import", pathToFileURL(preload).href, main, "serve", "--workspace", workspace, "--memory"];
  const child = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  onTestFinished(() => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
  });
  let stdout = "";
  let stderr = "";
  const ready = Promise.withResolvers<undefined>();
  const probed = Promise.withResolvers<undefined>();
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
    if (stdout.includes('"ready"')) {
      ready.resolve(undefined);
    }
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
    if (stderr.includes("\n")) {
      probed.resolve(undefined);
    }
  });
  await ready.promise;
  child.kill("SIGUSR2");
  await probed.promise;
  expect(JSON.parse(stderr)).toEqual({ before: true, after: false });
  child.kill("SIGTERM");
  await once(child, "exit");
  expect(stdout).not.toContain(env.QUASIT_ENCRYPTION_KEY);
}, 30_000);
