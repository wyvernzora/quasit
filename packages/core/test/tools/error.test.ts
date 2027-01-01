import { expect, it } from "vitest";

import {
  codes,
  type HostTool,
  type Invocation,
  QuasitError,
  reportedError,
  type TaskLimits,
  ToolError,
} from "@quasit/core";

import { attempt, ending, hostTool, type JournalRecord } from "../support/journal.js";
import { limited } from "../support/journal-world.js";
import { callsOf, positionsWith } from "../support/recording/observations.js";
import { task } from "../support/test-run.js";

const Lookalike = class ToolError extends Error {
  override name = "ToolError";
};

const bound = (name: string, target: string, limits: Partial<TaskLimits> = {}) =>
  limited(task(name, [{ alias: "next", target }]), limits);

const callNext = ({ call }: Invocation) => call("next", {});

/** Evaluate `root`, which calls `child`, whose limits are given and which notes how its call of the host tool `write` fails. */
async function evaluate(execute: HostTool["execute"], limits: Partial<TaskLimits> = {}) {
  const caught: unknown[] = [];
  const child = (invocation: Invocation) =>
    callNext(invocation).catch((error: unknown) => {
      caught.push(error);
      return {};
    });
  const world = {
    revisions: [bound("root", "child"), bound("child", "write", limits)],
    handlers: { root: callNext, child },
    tools: [hostTool("write", execute)],
  };
  const { result, settled, journal } = attempt(world);
  const ended = await ending(result);
  await settled;
  return { ended, caught: caught[0], records: journal.records };
}

async function throwing(thrown: unknown): Promise<never> {
  await Promise.resolve();
  throw thrown;
}

/** How the call of the host tool is recorded to have ended. */
const answerOf = (records: readonly JournalRecord[]) => callsOf(records, "write")[0]?.answer?.body;

it("gives the direct caller a reported error's text, capped, and nothing for any other throw", async () => {
  const text = "Ticket 7 is closed. Reopen it first.";
  const reported = await evaluate(() => throwing(new ToolError(text)));
  expect(reported.caught).toMatchObject({ code: codes.tool, message: "Tool failed: next" });
  expect(reportedError(reported.caught)).toBe(text);
  expect(answerOf(reported.records)).toMatchObject({ error: codes.tool, errorText: text, chargedBytes: text.length });
  const long = await evaluate(() => throwing(new ToolError("x".repeat(5000))));
  expect(reportedError(long.caught)).toBe("x".repeat(1024));
  expect(answerOf(long.records)).toMatchObject({ errorText: "x".repeat(1024), chargedBytes: 1024 });
  const others = [
    new Error("private"),
    "private",
    { text: "private", message: "private" },
    new QuasitError(codes.tool, "private", { cause: new ToolError("private") }),
    // A dependency can bundle its own class of that name, whose messages carry paths and command output.
    Object.assign(new Error("private"), { name: "ToolError" }),
    new Lookalike("private"),
  ];
  for (const thrown of others) {
    const { caught, records } = await evaluate(() => throwing(thrown));
    expect(caught).toMatchObject({ code: codes.tool, message: "Tool failed: next" });
    expect(reportedError(caught)).toBeUndefined();
    expect(answerOf(records)).toMatchObject({ error: codes.tool, message: "Tool failed: next", chargedBytes: 0 });
    expect(answerOf(records)).not.toHaveProperty("errorText");
    expect(positionsWith(records, "private")).toEqual([]);
  }
});

it("charges the reported text's UTF-8 bytes against the byte budget like an output", async () => {
  // 20 characters fit in 32 bytes, but their 40 bytes of UTF-8 do not.
  for (const text of ["y".repeat(64), "é".repeat(20)]) {
    const { ended, caught, records } = await evaluate(() => throwing(new ToolError(text)), { maxBytes: 32 });
    expect(ended).toMatchObject({ code: codes.limit });
    expect(caught).toMatchObject({ code: codes.limit });
    expect(reportedError(caught)).toBeUndefined();
    expect(answerOf(records)).toMatchObject({ error: codes.limit, chargedBytes: Buffer.byteLength(text) });
  }
});

it("an answer over the byte budget fails with limit and is recorded without its text, as an error or an output", async () => {
  const text = "z".repeat(64);
  for (const execute of [() => Promise.reject(new ToolError(text)), () => Promise.resolve({ text })]) {
    const { ended, caught, records } = await evaluate(execute, { maxBytes: 32 });
    expect(ended).toMatchObject({ code: codes.limit });
    expect(caught).toMatchObject({ code: codes.limit });
    expect(reportedError(caught)).toBeUndefined();
    expect(JSON.stringify([ended, caught])).not.toContain(text);
    expect(answerOf(records)).toMatchObject({ status: "failed", error: codes.limit, message: "Exceeded maxBytes" });
    expect(positionsWith(records, text)).toEqual([]);
  }
});

it("keeps the text at the failed call: its result has it, the failed task and the run do not", async () => {
  const text = "Ticket 7 is closed.";
  let parentSaw: unknown;
  const world = {
    revisions: [bound("root", "child"), bound("child", "write")],
    handlers: {
      root: async ({ call }: Invocation) => {
        parentSaw = await call("next", {}).catch((error: unknown) => error);
        throw parentSaw;
      },
      child: callNext,
    },
    tools: [hostTool("write", () => throwing(new ToolError(text)))],
  };
  const { result, journal } = attempt(world);
  const error = await ending(result);
  expect(parentSaw).toMatchObject({ code: codes.tool });
  expect(reportedError(parentSaw)).toBeUndefined();
  expect(error).toMatchObject({ code: codes.tool });
  expect(reportedError(error)).toBeUndefined();
  expect(error).not.toHaveProperty("cause");
  const [root, child, write] = callsOf(journal.records).map(({ answer }) => answer?.body);
  for (const body of [root, child, write]) {
    expect(body).toMatchObject({ status: "failed", error: codes.tool });
  }
  expect(write).toHaveProperty("errorText", text);
  expect(child).not.toHaveProperty("errorText");
  expect(root).not.toHaveProperty("errorText");
  const place = callsOf(journal.records, "write").map(({ answer }) => answer?.position);
  expect(positionsWith(journal.records, text)).toEqual(place);
});
