import { type HostTool, type JsonObject, ToolError } from "@quasit/core";

/** The longest wait, 30 days. */
const maxSeconds = 2_592_000;

const at = { type: "string", description: "A date and time with its zone, such as 2027-02-01T09:00:00Z" };
const seconds = { type: "integer", minimum: 1, maximum: maxSeconds };
const title = { type: "string", minLength: 1, maxLength: 200 };
const details = { type: "string", maxLength: 20_000 };
const expiresInSeconds = { type: "integer", minimum: 60, maximum: maxSeconds };
const wentOn = { type: "string", description: "A date and time in UTC" };
const note = { type: "string" };

function closed(properties: JsonObject, required: string[]): JsonObject {
  return { type: "object", properties, required, additionalProperties: false };
}

export const untilContract = {
  name: "wait/until",
  description:
    "Wait until a date and time, at most 30 days from now, and answer when the task went on. A time that has passed " +
    "is not waited for. Time limits of the task do not count the wait. Give back every lease first: a task that holds " +
    "one cannot wait.",
  input: closed({ at }, ["at"]),
  output: closed({ at: wentOn }, ["at"]),
};

export const forContract = {
  name: "wait/for",
  description:
    "Wait for a number of seconds, at most 30 days, and answer when the task went on. Time limits of the task do not " +
    "count the wait. Give back every lease first: a task that holds one cannot wait.",
  input: closed({ seconds }, ["seconds"]),
  output: closed({ at: wentOn }, ["at"]),
};

export const approvalContract = {
  name: "approval/request",
  description:
    "Ask a person to approve what the task is about to do, and wait for the answer. Say in title and details exactly " +
    "what will be done, since the person sees nothing else. Answers only if it was approved, with the person's note " +
    "if there is one. If it is refused or nobody answers in time, the call fails: then do not do it. Give back every " +
    "lease first: a task that holds one cannot ask.",
  input: closed({ title, details, expiresInSeconds }, ["title", "expiresInSeconds"]),
  output: closed({ at: wentOn, note }, ["at"]),
};

const zonedTime = /^(\d{4}-\d\d-\d\d)T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/;

function instantOf(text: string) {
  const day = zonedTime.exec(text)?.[1];
  // Of a longer fraction `Date` can make up to a second.
  const time = Date.parse(text.replace(/(\.\d{3})\d+/, "$1"));
  // `Date` takes February 30 for March 2.
  const isReal = day !== undefined && !Number.isNaN(time) && new Date(day).toISOString().startsWith(day);
  if (!isReal) {
    throw new ToolError("This is no date and time with its zone. Give one that exists, such as 2027-02-01T09:00:00Z.");
  }
  return time;
}

/**
 * When a call of `wait/until` or `wait/for` that began at `beganAt` is due, which can be before that. Both are in epoch
 * milliseconds.
 */
export function dueAt(input: JsonObject, beganAt: number) {
  if (typeof input.at !== "string") {
    return beganAt + (input.seconds as number) * 1000;
  }
  const due = instantOf(input.at);
  if (due - beganAt > maxSeconds * 1000) {
    throw new ToolError("This date and time is more than 30 days ahead, and no wait is longer than that.");
  }
  return due;
}

/** The three in a test, where no time goes by and nobody is asked. `now` is the instant of the call. */
export function testedWaits(now: () => number, holdsLease: () => boolean): HostTool[] {
  const unlessHolding =
    (answer: (input: JsonObject) => JsonObject): HostTool["execute"] =>
    input =>
      new Promise(resolve => {
        if (holdsLease()) {
          throw new ToolError("Give back every lease first. A run that holds one cannot wait.");
        }
        resolve(answer(input));
      });
  const wait = unlessHolding(input => {
    const beganAt = now();
    return { at: new Date(Math.max(dueAt(input, beganAt), beganAt)).toISOString() };
  });
  const ask = unlessHolding(() => {
    throw new ToolError("A test asks nobody for an approval. Give the test an answer for this tool.");
  });
  return [
    { contract: untilContract, driver: "host", readOnly: true, execute: wait },
    { contract: forContract, driver: "host", readOnly: true, execute: wait },
    { contract: approvalContract, driver: "host", execute: ask },
  ];
}
