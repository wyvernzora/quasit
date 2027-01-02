import { spawn } from "node:child_process";
import { once } from "node:events";

import { expect, test } from "vitest";

import { main } from "./process.js";

const usage = "Usage: quasit serve [--hold] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]";

test.each([[[]], [["start", "echo"]]])(
  "quasit %j prints the usage and exits 2",
  async args => {
    const child = spawn(process.execPath, [main, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const [code] = (await once(child, "exit")) as [number | null];
    expect({ code, stdout, stderr }).toEqual({ code: 2, stdout: "", stderr: usage + "\n" });
  },
  10000,
);
