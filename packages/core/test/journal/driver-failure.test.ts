import { expect, it } from "vitest";

import { codes, type Invocation, type JsonObject, QuasitError } from "@quasit/core";

import { attempt, ending, outline } from "../support/journal.js";
import { family, limited, world } from "../support/journal-world.js";
import { type RunTime, runTime } from "../support/run-time.js";
import type { Handler } from "../support/test-run.js";

const timeoutMs = 100;
const revisions = family.map(one => limited(one, { timeoutMs }));

it.each([
  {
    what: "changes its error",
    then: (_: Invocation, thrown: QuasitError) => {
      Object.assign(thrown, { code: codes.limit });
    },
  },
  {
    what: "lets its time end",
    then: (_: Invocation, __: QuasitError, time: RunTime) => {
      time.block(2 * timeoutMs);
    },
  },
  {
    what: "makes a call",
    then: ({ call }: Invocation) => {
      call("a", {}).catch(() => undefined);
    },
  },
])("a root whose driver $what right after it failed ends with that failure alone", async ({ then }) => {
  const time = runTime(60_000);
  const root: Handler = invocation => {
    const { promise, reject } = Promise.withResolvers<JsonObject>();
    queueMicrotask(() => {
      const thrown = new QuasitError(codes.provider, "sentinel");
      reject(thrown);
      // After what waits for the rejection is called.
      queueMicrotask(() => {
        then(invocation, thrown, time);
      });
    });
    return promise;
  };
  const made = world({ root });
  const { result, settled, journal } = attempt({ ...made, revisions }, [], { clock: time.clock });
  expect(await ending(result)).toMatchObject({ code: codes.provider });
  await settled;
  expect(outline(journal.records)).toEqual(["0 open 0", "1 enter 0", "2 close 0 failed"]);
  expect(made.ran).toEqual([]);
});
