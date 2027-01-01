import { test } from "vitest";

import { randomName } from "../store/database.js";

// The SDK takes no workflow once it is launched, which whichever test file comes first does for all.
import "./carrying.ts";
import "./deleting.ts";
import "./recording.ts";
import { type DurableWorker, openDurableWorker } from "./worker.ts";

/** A test on this Vitest worker's own SDK runtime and database, opened for its first such test, closed after its last. */
export const durableTest = test.extend<{ $worker: { durable: DurableWorker } }>({
  durable: [
    // Vitest reads the fixtures this one needs from the pattern.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const worker = await openDurableWorker(randomName("quasit_test"));
      await use(worker);
      await worker.close();
    },
    { scope: "worker" },
  ],
});
