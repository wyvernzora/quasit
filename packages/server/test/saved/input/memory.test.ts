import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { expect, it, vi } from "vitest";

import { BodyReader } from "../../../src/saved/input/reader.js";
import { outcome, producer, readParts, turns } from "../../support/saved/body-streams.js";

setFlagsFromString("--expose-gc");
const collectGarbage = runInNewContext("gc") as () => void;

it("lets go of a large buffer that a small chunk was a view of", async () => {
  const buffers: WeakRef<ArrayBuffer>[] = [];
  const parts = (function* () {
    const large = new ArrayBuffer(1_000_000);
    buffers.push(new WeakRef(large));
    const chunk = new Uint8Array(large, 0, 1);
    chunk.set(Buffer.from("["));
    yield chunk;
  })();
  const controller = new AbortController();
  const { stream, seen } = producer(parts, "holds");
  const ended = outcome(new BodyReader().read({ stream, signal: controller.signal }));
  await turns(5);
  expect(seen).toEqual({ pulls: 2, cancelled: false });

  collectGarbage();
  expect(buffers.map(buffer => buffer.deref())).toEqual([undefined]);
  controller.abort();
  expect(await ended).toBe("aborted");
});

it("keeps nothing of a body in the refusal of it", async () => {
  const maxBytes = 1_048_576;
  const allocate = vi.spyOn(Buffer, "allocUnsafeSlow");
  const body = `["${"a".repeat(1_048_400)}",${"[".repeat(64)}`;
  const refusal = await readParts(new BodyReader(), [body]).catch((error: unknown) => error);
  // The runtime makes the chunk that is read in the same way, a little smaller.
  const buffers = allocate.mock.results
    .map(({ value }) => value as Buffer)
    .filter(({ length }) => length === maxBytes)
    .map(buffer => new WeakRef(buffer));
  allocate.mockClear();
  allocate.mockRestore();
  await turns(5);

  collectGarbage();
  expect(buffers.map(buffer => buffer.deref()?.length)).toEqual([undefined]);
  expect(refusal).toMatchObject({ reason: "too_deep" });
});
