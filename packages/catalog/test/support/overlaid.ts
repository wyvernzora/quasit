import { realpath } from "node:fs/promises";

import { expect } from "vitest";

import { filesystemCatalog, gitCatalog, parseOverlay, type OverlaidSnapshot } from "@quasit/catalog";

import { both, committed, settle, type Files } from "./both.js";
import { formats } from "./workspace.js";

/** Both readers' loads of `files` under tasks/ and `outside` at the root, under `overlay`, prefixes taken out. */
export async function overlaid(files: Files, outside: Files, overlay: object) {
  const base = await committed(files, outside);
  const real = await realpath(base.root);
  const parsed = parseOverlay(overlay, formats);
  const disk = await settle(
    () => filesystemCatalog(formats, base.root).overlaid(parsed),
    [real + "/", base.root + "/"],
  );
  const commit = await settle(
    async () => (await gitCatalog(formats, base.repository, base.head)).overlaid(parsed),
    [base.head.slice(0, 12) + ":"],
  );
  return { ...base, parsed, disk, commit };
}

/** The files of a workspace holding `files` under tasks/ and `outside` at its root, with `overlay` written to it. */
export function written(files: Files, outside: Files, overlay: Record<string, string | null>) {
  const all: Record<string, string | Uint8Array> = { ...outside };
  for (const [path, contents] of Object.entries(files)) {
    all["tasks/" + path] = contents;
  }
  for (const [path, text] of Object.entries(overlay)) {
    if (text === null) {
      Reflect.deleteProperty(all, path);
    } else {
      all[path] = text;
    }
  }
  const own: Files = {};
  const rest: Files = {};
  for (const [path, contents] of Object.entries(all)) {
    if (path.startsWith("tasks/")) {
      own[path.slice("tasks/".length)] = contents;
    } else {
      rest[path] = contents;
    }
  }
  return { own, rest };
}

export const loaded = (result: { tasks?: unknown }) => result.tasks as OverlaidSnapshot;

/**
 * Load under `overlay` from both readers and expect exactly what an ordinary load of a workspace holding the changed
 * files gives, refusal included, with the commit reader naming the base commit. Returns the working tree's result.
 */
export async function expectWritten(files: Files, outside: Files, overlay: Record<string, string | null>) {
  const { disk, commit, head } = await overlaid(files, outside, overlay);
  const { own, rest } = written(files, outside, overlay);
  const plain = await both(own, rest);
  if (disk.error !== undefined) {
    expect(disk).toEqual(plain.disk);
    expect(commit).toEqual(disk);
    expect(plain.commit).toEqual(disk);
    return disk;
  }
  const { files: read, directories, ...snapshot } = loaded(disk);
  expect(snapshot).toEqual(plain.disk.tasks);
  expect(commit).toEqual({ tasks: { ...loaded(disk), commit: head } });
  expect(plain.commit).toEqual({ tasks: { ...snapshot, commit: plain.head } });
  expect([...read.keys()].sort()).toEqual([...snapshot.tasks.keys()].sort());
  expect([...directories.keys()].sort()).toEqual([...snapshot.tasks.keys()].sort());
  return disk;
}
