import { symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { filesystemCatalog, gitCatalog, parseOverlay } from "@quasit/catalog";

import { commit as commitAll } from "../../../../test/git-fixture.js";
import { at, committed, task, type Files } from "../support/both.js";
import { code, formats, metadata } from "../support/workspace.js";

const one = '{ "input": { "id": "T-1" } }\n';

/** The case files both readers give for `files` under `overlay`, and whether each named any without the option. */
async function readCases(files: Files, overlay: object, prepare?: (root: string) => Promise<void>) {
  const base = await committed(files);
  if (prepare) {
    await prepare(base.root);
    commitAll(base.root);
  }
  const parsed = parseOverlay(overlay, formats);
  const disk = filesystemCatalog(formats, base.root);
  const commit = await gitCatalog(formats, base.repository, "HEAD");
  const loads = await Promise.all([
    disk.overlaid(parsed, { cases: true }),
    commit.overlaid(parsed, { cases: true }),
    disk.overlaid(parsed),
    commit.overlaid(parsed),
  ]);
  const [fromDisk, fromCommit] = loads.map(({ cases }) => (cases ? Object.fromEntries(cases) : undefined));
  return { disk: fromDisk, commit: fromCommit, unasked: loads.slice(2).map(loaded => "cases" in loaded), base };
}

describe("the case files of a load under an overlay, from a working tree and from a commit alike", () => {
  const files = {
    ...at("x", task),
    ...at("ns/y", task),
    ...at("ns/cases/t", task),
    "x/cases/old.json": "{}\n",
    // Not a case, and listed all the same, so that it can be seen and put right.
    "x/cases/bad.json": "[",
    "x/cases/notes.txt": "notes",
    "x/cases/Upper.json": "{}",
    "x/cases/sub/deep.json": "{}",
    "x/cases/empty.json": "",
    "x/cases/binary.json": new Uint8Array([255, 254]),
    // A task in a namespace named cases, whose own cases an overlay cannot name.
    "ns/cases/t/cases/a.json": "{}",
    // A cases/ of a namespace, which is no task.
    "ns/cases/b.json": "{}",
  };

  it("are each case file an overlay may name, read as it is, by its path, and only when asked for", async () => {
    const { disk, commit, unasked } = await readCases(files, {});
    expect(disk).toEqual({ "tasks/x/cases/bad.json": "[", "tasks/x/cases/old.json": "{}\n" });
    expect(Object.keys(disk ?? {})).toEqual(["tasks/x/cases/bad.json", "tasks/x/cases/old.json"]);
    expect(commit).toEqual(disk);
    expect(unasked).toEqual([false, false]);
  });

  it("are as the overlay writes and deletes them", async () => {
    const overlay = {
      "tasks/x/cases/new.json": one,
      "tasks/x/cases/old.json": null,
      "tasks/x/cases/bad.json": one,
      "tasks/ns/y/cases/a.json": one,
      "tasks/fresh/task.yaml": metadata,
      "tasks/fresh/task.txt": code,
      "tasks/fresh/cases/first.json": one,
    };
    const { disk, commit } = await readCases(files, overlay);
    expect(disk).toEqual({
      "tasks/fresh/cases/first.json": one,
      "tasks/ns/y/cases/a.json": one,
      "tasks/x/cases/bad.json": one,
      "tasks/x/cases/new.json": one,
    });
    expect(Object.keys(disk ?? {})).toEqual(Object.keys(disk ?? {}).sort());
    expect(commit).toEqual(disk);
  });

  it("go with a task whose files the overlay deletes", async () => {
    const { disk, commit } = await readCases(files, { "tasks/x/task.yaml": null, "tasks/x/task.txt": null });
    expect(disk).toEqual({});
    expect(commit).toEqual({});
  });

  it("leave out a symbolic link", async () => {
    const link = async (root: string) => {
      await writeFile(join(root, "outside.json"), "{}");
      await symlink("../../../outside.json", join(root, "tasks/x/cases/link.json"));
    };
    const { disk, commit } = await readCases({ ...at("x", task), "x/cases/old.json": "{}" }, {}, link);
    expect(disk).toEqual({ "tasks/x/cases/old.json": "{}" });
    expect(commit).toEqual(disk);
  });
});
