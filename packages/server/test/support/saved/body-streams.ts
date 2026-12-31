import { setImmediate as nextTurn } from "node:timers/promises";

import type { BodyInput, BodyReader } from "../../../src/saved/input/reader.js";
import { BodyRefusal } from "../../../src/saved/input/refusal.js";

type Part = string | Uint8Array;

/** A stream that gives a part only when it is asked for one, and says what became of it. */
export function producer(parts: Iterable<Part>, atEnd: "closes" | "holds" | "fails" = "closes") {
  const left = parts[Symbol.iterator]();
  const seen = { pulls: 0, cancelled: false };
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        seen.pulls += 1;
        const next = left.next();
        if (!next.done) {
          controller.enqueue(typeof next.value === "string" ? Buffer.from(next.value) : next.value);
          return undefined;
        }
        if (atEnd === "holds") {
          return new Promise(() => undefined);
        }
        if (atEnd === "fails") {
          controller.error(new Error("socket secret"));
        } else {
          controller.close();
        }
        return undefined;
      },
      cancel() {
        seen.cancelled = true;
        // A producer that never answers.
        return new Promise(() => undefined);
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, seen };
}

type Told = Partial<Omit<BodyInput, "stream">>;

export const readParts = (reader: BodyReader, parts: Iterable<Part>, told: Told = {}) =>
  reader.read({ signal: new AbortController().signal, ...told, stream: producer(parts).stream });

export async function turns(count: number) {
  for (let turn = 0; turn < count; turn += 1) {
    await nextTurn();
  }
}

/** The reason of a refusal, or what came instead. A read that waits is given up after many turns of the event loop. */
export function outcome(reading: Promise<unknown>) {
  return Promise.race([
    reading.then(
      value => ({ value }),
      (error: unknown) => (error instanceof BodyRefusal ? error.reason : error),
    ),
    turns(200).then(() => "still reading"),
  ]);
}
