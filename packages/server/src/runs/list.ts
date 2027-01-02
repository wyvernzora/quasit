type Position = readonly [startedAt: number, runId: string];

/** Opaque to clients: base64url of the JSON of a place in a list, as `[startedAt, runId]`. */
export function writeCursor(at: readonly (number | string)[]) {
  return Buffer.from(JSON.stringify(at)).toString("base64url");
}

/** What a cursor holds, whatever it is. Undefined if that is no JSON. */
export function cursorValue(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

/** The position a cursor names, whose length and alphabet the API document has checked. */
export function readCursor(cursor: string): Position | undefined {
  const value = cursorValue(cursor);
  if (!Array.isArray(value) || value.length !== 2) {
    return undefined;
  }
  const [startedAt, runId] = value as unknown[];
  return Number.isFinite(startedAt) && typeof runId === "string" ? [startedAt as number, runId] : undefined;
}
