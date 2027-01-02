import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import * as files from "node:fs/promises";

import { expect, test, vi } from "vitest";
import type { Credential } from "@earendil-works/pi-ai";

import { CredentialFile, DamagedCredentials } from "../../src/credentials/file.js";
import { credentials } from "../support/codex/runtime.js";

vi.mock("node:fs/promises", async original => {
  const real = await original<typeof files>();
  return { ...real, writeFile: vi.fn(real.writeFile) };
});

const key = (name: string): Credential => ({ type: "api_key", key: name });

/** A store whose file holds this, or is not there. */
function storeOf(text?: string) {
  const { authPath, root } = credentials();
  if (text !== undefined) {
    writeFileSync(authPath, text, { mode: 0o644 });
  }
  return { file: new CredentialFile(authPath), authPath, root, text: () => readFileSync(authPath, "utf8") };
}

const before = JSON.stringify({
  kept: key("!echo $HOME"),
  old: { type: "oauth", access: "a", refresh: "r", expires: 1 },
});

test("the file is read as it is and written whole, for its owner alone", async () => {
  const { file, authPath, root, text } = storeOf(before);
  expect(await file.read("kept")).toEqual(key("!echo $HOME"));
  expect(await file.list()).toEqual([
    { providerId: "kept", type: "api_key" },
    { providerId: "old", type: "oauth" },
  ]);
  await file.modify("new", () => Promise.resolve(key("n")));
  await file.delete("old");
  expect(JSON.parse(text())).toEqual({ kept: key("!echo $HOME"), new: key("n") });
  expect([(statSync(authPath).mode & 0o777).toString(8), readdirSync(root)]).toEqual(["600", ["auth.json"]]);
});

test("a change that fails half-way or is no longer wanted leaves the file as it was", async () => {
  const { file, root, text } = storeOf(before);
  vi.mocked(files.writeFile).mockImplementationOnce(async path => {
    writeFileSync(path as string, before.slice(0, 20));
    await Promise.reject(new Error("ENOSPC"));
  });
  await expect(file.modify("old", () => Promise.resolve(key("n")))).rejects.toThrow("ENOSPC");
  expect([text(), readdirSync(root)]).toEqual([before, ["auth.json"]]);
  const ending = new AbortController();
  const late = () => {
    ending.abort(new Error("Ended"));
    return Promise.resolve(key("n"));
  };
  await expect(file.modify("old", late, { signal: ending.signal })).rejects.toThrow("Ended");
  expect([text(), readdirSync(root)]).toEqual([before, ["auth.json"]]);
});

test("a refresh and a sign-in at the same time both stay", async () => {
  const { file } = storeOf(before);
  const refreshed = Promise.withResolvers<Credential>();
  const refresh = file.modify("old", () => refreshed.promise);
  const signIn = file.modify("new", () => Promise.resolve(key("n")));
  setTimeout(() => {
    refreshed.resolve(key("rotated"));
  }, 20);
  await Promise.all([refresh, signIn]);
  expect([await file.read("old"), await file.read("new")]).toEqual([key("rotated"), key("n")]);
});

const old = { type: "oauth", access: "s3cr3t", refresh: "r", expires: 1 };
const other = { type: "of a later version" };
const endless = JSON.stringify({ old, other }).replace('"expires":1', '"expires":1e999');

test.each<[string, string, boolean, object]>([
  ["no JSON", "s3cr3t", true, {}],
  ["no object", "[]", true, {}],
  ["no credential where it is asked", JSON.stringify({ old: { ...old, refresh: 1 }, other }), true, { other }],
  ["an expiry that never comes", endless, true, { other }],
  ["something else for another provider", JSON.stringify({ old, other }), false, { other }],
  ["a byte order mark", "\uFEFF" + JSON.stringify({ old }), false, {}],
])("of a file with %s, a new credential replaces only what it has to", async (_, given, isDamaged, left) => {
  const { file, text } = storeOf(given);
  for (const asked of [() => file.read("old"), () => file.modify("old", () => Promise.resolve(undefined))]) {
    const answer = await asked().catch((error: unknown) => error);
    expect(answer).toEqual(isDamaged ? new DamagedCredentials() : old);
  }
  expect(text()).toBe(given);
  await file.modify("old", () => Promise.resolve(key("n")));
  expect(JSON.parse(text())).toEqual({ ...left, old: key("n") });
});

test("a file that is empty or not there holds nothing, and one that cannot be read is an error and stays", async () => {
  for (const { file } of [storeOf(), storeOf("")]) {
    expect([await file.list(), await file.read("old")]).toEqual([[], undefined]);
  }
  const { file, authPath } = storeOf();
  mkdirSync(authPath);
  await expect(file.list()).rejects.toMatchObject({ code: "EISDIR" });
  await expect(file.modify("new", () => Promise.resolve(key("n")))).rejects.toMatchObject({ code: "EISDIR" });
});

test("what a killed process did not finish is gone before the first change", async () => {
  const { authPath, root } = storeOf(before);
  writeFileSync(authPath + ".tmp", before);
  await new CredentialFile(authPath).delete("not there");
  expect(readdirSync(root)).toEqual(["auth.json"]);
});
