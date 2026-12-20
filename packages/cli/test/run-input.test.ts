import { access } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";

import { expect, test } from "vitest";

import { runCommand } from "../src/run/run-command.js";

import { echo, runIn, runWorkspace } from "./run-workspace.js";

const unusedInference = () => Promise.reject(new Error("No inference task runs here"));

const usage = "Usage: quasit run <task> [<json> | -] [--chat]";

function output(lines: string[]) {
  return (JSON.parse(lines.join("")) as { output: unknown }).output;
}

test("input comes from the argument, from stdin with -, or defaults to an empty object", async () => {
  const workspace = await runWorkspace(echo);
  const argument = await runIn(workspace, ["echo", '{"a":1}']);
  expect(argument).toMatchObject({ code: 0, errors: [], models: [] });
  expect(output(argument.lines)).toEqual({ a: 1 });
  const stdin = await runIn(workspace, ["echo", "-"], { stdin: '{"b":2}' });
  expect(stdin).toMatchObject({ code: 0, errors: [] });
  expect(output(stdin.lines)).toEqual({ b: 2 });
  const omitted = await runIn(workspace, ["echo", "--chat"]);
  expect(omitted).toMatchObject({ code: 0, errors: [] });
  expect(output(omitted.lines)).toEqual({});
});

test("malformed input and arguments fail as usage errors before any run", async () => {
  const workspace = await runWorkspace(echo);
  for (const input of ["{", "", "-"])
    expect(await runIn(workspace, ["echo", input])).toEqual({
      code: 2,
      lines: [],
      errors: ["Input is not valid JSON"],
      models: [],
    });
  for (const input of ["[]", "1", "null", '"text"'])
    expect(await runIn(workspace, ["echo", input])).toMatchObject({ code: 2, errors: ["Input must be a JSON object"] });
  expect(await runIn(workspace, ["echo", "-"], { stdin: "[1]" })).toMatchObject({
    code: 2,
    errors: ["Input must be a JSON object"],
  });
  for (const args of [[], ["echo", "{}", "{}"], ["echo", "--chat", "{}"]])
    expect(await runIn(workspace, args)).toEqual({ code: 2, lines: [], errors: [usage], models: [] });
  await expect(access(join(workspace, "history"))).rejects.toMatchObject({ code: "ENOENT" });
});

test("an unknown task fails clearly without a run", async () => {
  const workspace = await runWorkspace(echo);
  expect(await runIn(workspace, ["support/missing"])).toEqual({
    code: 1,
    lines: [],
    errors: ["Unknown task: support/missing"],
    models: [],
  });
  await expect(access(join(workspace, "history"))).rejects.toMatchObject({ code: "ENOENT" });
});

test("a missing or invalid secret names its variable and never prints a value", async () => {
  const config =
    "tickets-api:\n  driver: http\n  baseUrl: http://127.0.0.1:9\n  auth: { header: Authorization, secret: TOKEN }\n";
  const workspace = await runWorkspace({ ...echo, "connections.yaml": config });
  const missing = await runIn(workspace, ["echo"], { env: { OTHER: "s3cr3t-other" } });
  expect(missing).toEqual({
    code: 1,
    lines: [],
    errors: ["connections.yaml: Environment variable TOKEN for connection tickets-api is missing or empty"],
    models: [],
  });
  const invalid = await runIn(workspace, ["echo"], { env: { TOKEN: "s3cr3t\tvalue" } });
  expect(invalid).toMatchObject({ code: 1, lines: [] });
  expect(invalid.errors).toHaveLength(1);
  expect(invalid.errors[0]).toContain("TOKEN");
  expect(invalid.errors[0]).not.toContain("s3cr3t");
});

test("a cancelled run reports its code and run ID", async () => {
  const workspace = await runWorkspace(echo);
  const { code, lines, errors } = await runIn(workspace, ["echo"], { signal: AbortSignal.abort() });
  expect({ code, lines }).toEqual({ code: 1, lines: [] });
  const failure = JSON.parse(errors.join("")) as { runId: unknown; historyIncomplete: unknown };
  expect(Object.keys(failure).sort()).toEqual(["code", "historyIncomplete", "runId"]);
  expect(failure).toMatchObject({ code: "cancelled" });
  expect(failure.runId).toBeTypeOf("string");
  expect(failure.historyIncomplete).toBeTypeOf("boolean");
});

test("an interrupt ends a wait for input on stdin that never ends", async () => {
  const workspace = await runWorkspace(echo);
  const waiting = Promise.withResolvers<boolean>();
  const stdin = new Readable({
    read() {
      waiting.resolve(true);
    },
  });
  const controller = new AbortController();
  const errors: string[] = [];
  const output = { log: () => undefined, error: (line: string) => errors.push(line) };
  const host = { workspace, env: {}, stdin, signal: controller.signal, output, inference: unusedInference };
  const running = runCommand(["run", "echo", "-"], host);
  await waiting.promise;
  controller.abort();
  const outcome = await Promise.race([running, delay(2000).then(() => "waiting")]);
  expect({ outcome, errors }).toEqual({ outcome: 1, errors: ["Cancelled while reading input"] });
  await expect(access(join(workspace, "history"))).rejects.toMatchObject({ code: "ENOENT" });
});

test("input on stdin may be up to 1 MiB", async () => {
  const workspace = await runWorkspace(echo);
  // Trailing whitespace keeps the parsed input small, so only the read is near the bound.
  const padded = (bytes: number) => '{"a":1}' + " ".repeat(bytes - 7);
  const largest = await runIn(workspace, ["echo", "-"], { stdin: padded(1048576) });
  expect(largest).toMatchObject({ code: 0, errors: [] });
  expect(output(largest.lines)).toEqual({ a: 1 });
  expect(await runIn(workspace, ["echo", "-"], { stdin: padded(1048577) })).toEqual({
    code: 2,
    lines: [],
    errors: ["Input exceeds 1048576 bytes"],
    models: [],
  });
});
