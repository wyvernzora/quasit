import { expect, test } from "vitest";

import { codes } from "@quasit/core";

import { checkQueue } from "../../src/check/queue.js";

const never = new AbortController().signal;
const later = () => Date.now() + 60_000;

test("work runs one at a time in the order asked, and a caller that leaves the line does not let the next jump ahead", async () => {
  const queue = checkQueue();
  const order: string[] = [];
  const first = Promise.withResolvers<undefined>();
  const leaving = new AbortController();
  const running = queue(later(), never, async () => {
    order.push("first starts");
    await first.promise;
    order.push("first ends");
  });
  const left = queue(later(), leaving.signal, () => Promise.resolve(order.push("left runs")));
  const late = queue(Date.now() + 50, never, () => Promise.resolve(order.push("late runs")));
  const third = queue(later(), never, () => Promise.resolve(order.push("third runs")));
  leaving.abort();
  await expect(left).rejects.toMatchObject({ code: codes.cancelled });
  await expect(late).rejects.toMatchObject({ code: codes.timeout });
  expect(order).toEqual(["first starts"]);
  first.resolve(undefined);
  await Promise.all([running, third]);
  expect(order).toEqual(["first starts", "first ends", "third runs"]);
});

test("a caller whose signal has already aborted never runs", async () => {
  const aborted = AbortSignal.abort();
  await expect(checkQueue()(later(), aborted, () => Promise.resolve("ran"))).rejects.toMatchObject({
    code: codes.cancelled,
  });
});
