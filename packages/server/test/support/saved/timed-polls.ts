import { expect, onTestFinished, vi } from "vitest";

import { openPolls } from "../../../dist/saved/polls/timed.js";
import { takeInstallation } from "../../../dist/store/saved/bootstrap.js";
import type { PollHost } from "../../../src/saved/polls/poll.js";
import type { LogEntry } from "../../../src/server/log-sink.js";

import type { PolledInstallation } from "./polling.js";

/** Poll the automation of an installation in time, as the server does that has the lock of its database. */
export async function timedPolls({ host }: PolledInstallation) {
  const log: LogEntry[] = [];
  let looks = 0;
  let transactions = 0;
  const reads: PollHost["reads"] = {
    query: (text, values) => {
      looks += Number(text.includes("discarded_through"));
      return host.reads.query(text, values);
    },
  };
  const transact: PollHost["transact"] = work => {
    transactions += 1;
    return host.transact(work);
  };
  const polls = await openPolls({ ...host, reads, transact, log: entry => log.push(entry) });
  onTestFinished(() => polls.close());
  return {
    ...polls,
    log,
    /** How many transactions the polls have begun, and what lets go of earlier ones. */
    transactions: () => transactions,
    /** Resolves once two whole looks have begun and ended after this. */
    looked: async () => {
      const before = looks;
      await vi.waitFor(() => {
        polls.look();
        // One can be under way, and the next begins only when the one before has ended.
        expect(looks).toBeGreaterThan(before + 3);
      }, 10_000);
    },
  };
}

/** Have another server take the lock, which the one before has lost. */
export async function nextServer(installation: PolledInstallation, terminate: (session: never) => Promise<unknown>) {
  await terminate(installation.session as never);
  const { database } = await installation.takeOver();
  installation.present.database = Promise.resolve(database);
  await installation.host.transact(({ db }) => takeInstallation(db));
  return timedPolls(installation);
}
