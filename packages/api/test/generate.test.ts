import { execFile } from "node:child_process";
import { appendFile, cp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";

import { afterEach, beforeEach, expect, test } from "vitest";

const packageRoot = join(import.meta.dirname, "..");
// The script works on the package it sits in, so the tests run a copy of it in a copy of what it reads and writes.
const copy = join(packageRoot, ".generate-check-test");
const document = join(copy, "openapi.yaml");
const generatedType = join(copy, "src", "generated", "types", "failure.ts");
const generatedClient = join(copy, "src", "generated", "client.ts");

beforeEach(async () => {
  await rm(copy, { recursive: true, force: true });
  for (const part of [
    "openapi.yaml",
    "orval.config.mjs",
    "redocly.yaml",
    "scripts",
    join("src", "generated"),
    join("src", "send.ts"),
  ]) {
    await cp(join(packageRoot, part), join(copy, part), { recursive: true });
  }
});

afterEach(() => rm(copy, { recursive: true, force: true }));

/** The exit code of the copy's generate script. */
async function generate(...flags: string[]) {
  const script = join(copy, "scripts", "generate.mjs");
  const run = promisify(execFile)(process.execPath, [script, ...flags]);
  return run.then(
    () => 0,
    (error: unknown) => (error as { code?: number }).code,
  );
}

const slow = 60_000;

test("the check passes on what the document generates", { timeout: slow }, async () => {
  expect(await generate("--check")).toBe(0);
});

test(
  "the check fails on a generated type edited by hand, every time, and leaves the edit",
  { timeout: slow },
  async () => {
    await appendFile(generatedType, "// edited\n");
    const edited = await readFile(generatedType, "utf8");
    expect([await generate("--check"), await generate("--check")]).toEqual([1, 1]);
    expect(await readFile(generatedType, "utf8")).toBe(edited);
  },
);

test("the check fails on a document changed without generating", { timeout: slow }, async () => {
  await appendFile(document, "x-changed: true\n");
  expect([await generate("--check"), await generate("--check")]).toEqual([1, 1]);
});

test("generating from a document the generator cannot read fails", { timeout: slow }, async () => {
  const text = await readFile(document, "utf8");
  const broken = text.replaceAll("#/components/schemas/Failure", "#/components/schemas/Missing");
  expect(broken).not.toBe(text);
  await writeFile(document, broken);
  expect(await generate()).toBe(1);
});

// orval succeeds with this configuration.
test("generating without writing types fails", { timeout: slow }, async () => {
  const configuration = join(copy, "orval.config.mjs");
  const text = await readFile(configuration, "utf8");
  const setting = "schemas: './src/generated/types',";
  expect(text).toContain(setting);
  await writeFile(configuration, text.replace(setting, ""));
  expect(await generate()).toBe(1);
  await expect(readFile(generatedClient, "utf8")).resolves.toContain("export");
});
