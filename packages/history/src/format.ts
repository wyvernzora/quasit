import type { FileHandle } from "node:fs/promises";

import type { RunEvent, RunHeader, RunOutcome } from "@quasit/core";

import { isRunEvent } from "./is-run-event.js";

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Snapshot only the header fields shared by the reader and writer. */
export function checkedHeader({ runId, cell, startedAt }: RunHeader): RunHeader {
  if (typeof cell !== "string" || !Number.isFinite(startedAt)) throw new Error("Invalid run header");
  return { runId, cell, startedAt };
}

/** Check the format and directory identity before disclosing any trace data. */
export function parseHeader(bytes: Buffer, runId: string): RunHeader {
  const header = JSON.parse(utf8.decode(bytes)) as RunHeader & { version: number };
  if (header.version !== 1 || header.runId !== runId) throw new Error("Invalid run header");
  return checkedHeader(header);
}

/** Decode the same JSON that the writer enqueues or the reader finds on disk. */
export function parseEvent(line: string): RunEvent {
  const event: unknown = JSON.parse(line);
  if (!isRunEvent(event)) throw new Error("Invalid trace event");
  return event;
}

/** Listing only needs the last complete record. Scan backwards past any unfinished tail. */
async function lastRecord(file: FileHandle) {
  let { size } = await file.stat();
  const chunks: Buffer[] = [];
  let foundEnd = false;
  while (size) {
    const chunk = Buffer.alloc(Math.min(size, 4096));
    size -= chunk.length;
    const { bytesRead } = await file.read(chunk, 0, chunk.length, size);
    if (bytesRead !== chunk.length) throw new Error("Unexpected short trace read");
    chunks.push(chunk);
    for (let i = chunk.length - 1; i >= 0; i--) {
      if (chunk[i] !== 10) continue;
      if (foundEnd) return Buffer.concat(chunks.reverse()).subarray(i + 1);
      foundEnd = true;
    }
  }
  return Buffer.concat(chunks.reverse());
}

/** LF commits a record. Decode only complete lines since a crash can split a UTF-8 character. */
export async function readTrace(file: FileHandle, events?: RunEvent[]) {
  const bytes = events ? await file.readFile() : await lastRecord(file);
  let outcome: RunOutcome | undefined;
  let offset = 0;
  for (let end = bytes.indexOf(10); end >= 0; end = bytes.indexOf(10, offset)) {
    if (outcome) throw new Error("Event after terminal outcome");
    const event = parseEvent(utf8.decode(bytes.subarray(offset, end)));
    if (event.type === "ended") outcome = event.status;
    events?.push(event);
    offset = end + 1;
  }
  return { outcome, incompleteTail: offset !== bytes.length };
}
