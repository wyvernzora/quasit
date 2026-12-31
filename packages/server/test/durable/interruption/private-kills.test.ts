import { expect, it } from "vitest";

import { recordedStep, scriptOf } from "../../support/durable/hosted.ts";
import { hostToKill, interrupted, succeeded } from "../../support/durable/killed.ts";

const inNotes = "with: { namespace: notes }";
const test = { live: ["kv/set", "kv/get", "lease/claim"] };

/** Makes the call, and sets another value once that is answered. */
const calling = (call: string) =>
  scriptOf(
    "jobs/root",
    `const answer = await ${call};
    await tools.set({ key: "suffix", value: 1 });
    return { answer };`,
    { set: ["kv/set", inNotes], get: ["kv/get", inNotes], claim: "lease/claim" },
  );

const calls = [
  { what: "a set", call: `tools.set({ key: "one", value: 1 })`, answer: {} },
  {
    what: "a claim",
    call: `tools.claim({ entries: [{ key: "one" }], ttlSeconds: 600 })`,
    answer: { claimed: ["one"] },
  },
  { what: "a read", call: `tools.get({ key: "one" })`, answer: { found: false } },
];

const opened = ["0 4", "1 4:4:0:open", "2 4:4:0:enter", "3 4:4:0/0:call"];
const answered = [...opened, "4 4:4:0/0:result"];
const ended = [...answered, "5 4:4:0/1:call", "6 4:4:0/1:result", "7 4:4:0:close"];

const unanswered = { reason: "unanswered_call", position: 3, path: "0/0", count: 1 };
const inRoot = { reason: "ambiguous_stop", position: 1, path: "0", count: 1 };

it.each(calls)("$what on private state is not repeated, wherever its host is killed", async ({ call, answer }) => {
  const host = await hostToKill();
  const start = (cut: { before?: number; after?: number }) => host.start(calling(call), cut, {}, test);
  const beforeResult = await start({ before: 4 });
  await host.stopped(beforeResult, "4 4:4:0/0:result");
  await host.saved(beforeResult, opened);
  const afterResult = await start({ after: 4 });
  await host.stopped(afterResult, "4 4:4:0/0:result");
  await host.saved(afterResult, answered);
  const afterClose = await start({ after: 7 });
  await host.stopped(afterClose, "7 4:4:0:close");
  await host.saved(afterClose, ended);
  const result = await recordedStep(host.database, afterResult, 4, { kind: "result", path: "0/0" });
  expect(result).toMatchObject({ status: "succeeded", output: answer, operation: { order: 0 } });
  await host.kill();
  // The next host loads nothing for any of them, begins no step and opens no sandbox.
  expect((await host.decisions()).ends).toEqual([interrupted(unanswered), interrupted(inRoot), succeeded({ answer })]);
});
