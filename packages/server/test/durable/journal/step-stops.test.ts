import { randomUUID } from "node:crypto";
import { getEventListeners, once } from "node:events";

import { DBOS, Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { expect, vi } from "vitest";

import { untilStopped } from "../../../dist/durable/journal/step-stops.js";
import { unhandledRejections } from "../../support/durable/closing.ts";
import { patience } from "../../support/durable/hosted.ts";
import { gate } from "../../support/durable/library.ts";
import { withJournal } from "../../support/durable/recording.ts";
import { cancel } from "../../support/durable/sending.ts";
import { durableTest } from "../../support/durable/test.ts";

const listeners = (signal: AbortSignal | undefined) => signal && getEventListeners(signal, "abort").length;

/** Do this inside an actual step of a run, which may be cancelled meanwhile, and fail as it does. */
async function inStep(work: (id: string) => Promise<unknown>) {
  const id = randomUUID();
  const { promise: worked, resolve, reject } = Promise.withResolvers<unknown>();
  const step = () => work(id).then(resolve, reject);
  const ended = withJournal(id, () => DBOS.runStep(step, { name: "step" }));
  await Promise.all([worked, ended.catch(reject)]);
}

const signal = () => DBOS.stepStatus?.cancelSignal;

/** What ends the attempt in these tests, which its steps are told by `revoked`. */
function attempt() {
  const control = new AbortController();
  return {
    stop: vi.fn(),
    revoked: control.signal,
    revoke: () => {
      control.abort(revocation);
    },
  };
}

const revocation = new Error("the attempt records nothing more");

durableTest("a step ends with its work and listens to nothing after", async ({ durable }) => {
  const { stop, revoked } = attempt();
  let during: unknown;
  let after: unknown;
  await inStep(async () => {
    const cancelSignal = signal();
    const work = async () => {
      during = await Promise.resolve(listeners(cancelSignal));
      return "done";
    };
    await expect(untilStopped({ stop, revoked }, work)).resolves.toBe("done");
    after = [listeners(cancelSignal), listeners(revoked)];
  });
  expect({ during, after }).toEqual({ during: 1, after: [0, 0] });
  expect(stop).not.toHaveBeenCalled();
  expect(durable.runs().state.status).toBe("running");
});

durableTest(
  "a step tells of the cancellation of its run, and ends once its attempt is revoked",
  async ({ durable }) => {
    const { stop, revoked, revoke } = attempt();
    const rejections = unhandledRejections();
    let after: unknown;
    await inStep(async id => {
      const cancelSignal = signal();
      const late = gate();
      const ended = untilStopped({ stop, revoked }, () => late.pass().then(() => Promise.reject(new Error("late"))));
      await cancel(durable.database, id);
      await expect.poll(() => stop.mock.calls, patience).toHaveLength(1);
      const refused = expect(ended).rejects.toBe(revocation);
      revoke();
      await refused;
      after = [listeners(cancelSignal), listeners(revoked)];
      late.open();
    });
    expect(stop.mock.calls).toEqual([[expect.any(LibraryError.DBOSWorkflowCancelledError)]]);
    expect(after).toEqual([0, 0]);
    expect(rejections).toEqual([]);
  },
);

durableTest("a step that was stopped before its work begins does none of it", async ({ durable }) => {
  const { stop, revoked } = attempt();
  const work = vi.fn(() => Promise.resolve());
  await inStep(async id => {
    const cancelSignal = signal();
    await cancel(durable.database, id);
    await (cancelSignal && once(cancelSignal, "abort"));
    await expect(untilStopped({ stop, revoked }, work)).rejects.toBe(cancelSignal?.reason);
    expect(stop.mock.calls).toEqual([[cancelSignal?.reason]]);
  });
  const ended = attempt();
  ended.revoke();
  await inStep(() => expect(untilStopped(ended, work)).rejects.toBe(revocation));
  expect(work).not.toHaveBeenCalled();
});
