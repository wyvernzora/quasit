import { expect, it } from "vitest";

import { BodyReader } from "../../../src/saved/input/reader.js";
import { outcome, producer, readParts, turns } from "../../support/saved/body-streams.js";

/** A read of a body whose end never comes. */
function heldRead(reader: BodyReader, parts: Iterable<string> = ["["]) {
  const controller = new AbortController();
  const { stream, seen } = producer(parts, "holds");
  return {
    seen,
    abort: () => {
      controller.abort();
    },
    ended: outcome(reader.read({ stream, signal: controller.signal })),
  };
}

/** What comes of one more body. A refusal as busy comes without a turn of the event loop. */
async function oneMore(reader: BodyReader) {
  const { stream, seen } = producer(["1"]);
  const ended = await outcome(reader.read({ stream, signal: new AbortController().signal }));
  return { ended, ...seen };
}

const refusedUnread = { ended: "busy", pulls: 0, cancelled: true };

it("refuses a body past the limit without reading it, and a place freed by an abort opens a turn later", async () => {
  const reader = new BodyReader({ active: 2 });
  const first = heldRead(reader);
  const second = heldRead(reader);
  await turns(5);

  expect(await oneMore(reader)).toEqual(refusedUnread);

  first.abort();
  expect(await first.ended).toBe("aborted");
  expect(first.seen.cancelled).toBe(true);
  expect(await oneMore(reader)).toEqual(refusedUnread);

  await turns(1);
  const third = heldRead(reader);
  expect(await oneMore(reader)).toEqual(refusedUnread);
  second.abort();
  third.abort();
  expect([await second.ended, await third.ended]).toEqual(["aborted", "aborted"]);
});

it("frees one place, once, when the abort comes as a body has just been read", async () => {
  const reader = new BodyReader({ active: 1 });
  const controller = new AbortController();
  expect(await reader.read({ stream: producer(["1"]).stream, signal: controller.signal })).toBe(1);
  controller.abort();
  expect(await oneMore(reader)).toEqual(refusedUnread);
  await turns(2);
  const next = heldRead(reader);
  expect(await oneMore(reader)).toEqual(refusedUnread);
  next.abort();
  expect(await next.ended).toBe("aborted");
});

it("frees its place after a refusal of any kind", async () => {
  const reader = new BodyReader({ active: 1, bytes: 13, depth: 1, values: 3 });
  const reasons: unknown[] = [];
  for (const body of ["[[1]]", "[1,2,3]", "12345678901234", '{"a":1,"a":2}', "x", "1"]) {
    reasons.push(await outcome(readParts(reader, [body])));
    await turns(1);
  }
  expect(reasons).toEqual(["too_deep", "too_many_values", "too_large", "repeated_name", "malformed", { value: 1 }]);
});

it("stops when the producer fails", async () => {
  const { stream } = producer(["["], "fails");
  const reading = new BodyReader().read({ stream, signal: new AbortController().signal });
  await expect(reading).rejects.toMatchObject({ reason: "aborted", code: "cancelled" });
  await expect(reading).rejects.not.toHaveProperty("cause");
});

it("hears an abort during an endless supply of empty chunks", async () => {
  const empty = (function* () {
    // Bounded, so that a reader that never gives up its turn fails the test instead of hanging it.
    for (let chunk = 0; chunk < 100_000; chunk += 1) {
      yield "";
    }
  })();
  const endless = heldRead(new BodyReader(), empty);
  await turns(5);
  endless.abort();
  expect(await endless.ended).toBe("aborted");
  expect(endless.seen.pulls).toBeLessThan(100);
});
