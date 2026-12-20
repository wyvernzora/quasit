import { constants, type Stats } from "node:fs";
import { lstat, mkdir, open, rename, writeFile, type FileHandle } from "node:fs/promises";
import { join } from "node:path";

import type { RunHeader } from "@quasit/core";

/** One ASCII component, so the character limit is also the byte limit. */
export function validRunId(runId: string) {
  return typeof runId === "string" && /^[A-Za-z0-9_-]{1,255}$/.test(runId);
}

function runDirectory(root: string, runId: string) {
  if (!validRunId(runId)) throw new Error("Invalid run ID");
  return join(root, runId);
}

function missing(error: unknown) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

/** Check each directory from the trusted workspace down, without following links. */
export async function directory(path: string) {
  const info = await lstat(path).catch(missing);
  if (!info) return false;
  if (!info.isDirectory()) throw new Error("Expected a history directory");
  return true;
}

/** Publish the header only once both files exist. An abandoned reservation stays exclusive. */
export async function reserve(root: string, header: RunHeader) {
  const path = runDirectory(root, header.runId);
  await mkdir(root, { mode: 0o700 }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  });
  if (!(await directory(root))) throw new Error("Missing history directory");
  await mkdir(path, { mode: 0o700 });
  const temporary = join(path, "run.tmp");
  const options = { flag: "wx", mode: 0o600 };
  await writeFile(temporary, JSON.stringify({ version: 1, ...header }) + "\n", options);
  const trace = join(path, "trace.jsonl");
  await writeFile(trace, "", options);
  const identity = await lstat(trace);
  await rename(temporary, join(path, "run.json"));
  return identity;
}

/** Refuse special files, symlinks and hard links, including on every subsequent append. */
export async function withFile<T>(path: string, flags: number, use: (file: FileHandle, info: Stats) => Promise<T>) {
  const file = await open(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1) throw new Error("Expected a private regular file");
    return await use(file, info);
  } finally {
    await file.close();
  }
}

export async function readHeader(path: string) {
  return withFile(join(path, "run.json"), constants.O_RDONLY, file => file.readFile()).catch(missing);
}

/** A failed or partial write must never be followed by another line. */
export async function appendLine(root: string, runId: string, expected: Stats, line: string) {
  const path = runDirectory(root, runId);
  if (!(await directory(root)) || !(await directory(path))) throw new Error("Missing run");
  await withFile(join(path, "trace.jsonl"), constants.O_WRONLY | constants.O_APPEND, async (file, info) => {
    if (info.dev !== expected.dev || info.ino !== expected.ino || info.size !== expected.size)
      throw new Error("Trace changed outside the writer");
    await file.writeFile(line);
    expected.size += Buffer.byteLength(line);
  });
}

/** Create the empty interruption marker exclusively. Report whether this call created it. */
export async function markInterrupted(root: string, runId: string) {
  const path = runDirectory(root, runId);
  if (!(await directory(root)) || !(await directory(path))) throw new Error("Missing run");
  try {
    await writeFile(join(path, "interrupted"), "", { flag: "wx", mode: 0o600 });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}
