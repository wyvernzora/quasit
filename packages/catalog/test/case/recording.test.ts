import { expect, test } from "vitest";

import { type EndedRun, recordedCase } from "@quasit/catalog/case";

type Events = EndedRun["events"];

const typescript = { driver: "typescript", revision: "v" };
const inference = { driver: "inference", revision: "v" };
const http = { driver: "http", mode: "live" };
const ok = (output: Record<string, unknown>) => ({ status: "succeeded", output: { value: output } });
const failed = { status: "failed", error: "tool" };

interface Call {
  readonly id: string;
  readonly parent?: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
}

/** The start and the finish of one call, made by the root `r` unless it names another. */
const call = ({ id, parent = "r", name, input }: Call, made: object, end: object): Events => [
  { type: "started", invocationId: id, parentId: parent, name, input: { value: input }, ...made },
  { type: "finished", invocationId: id, ...end },
];

/** A run of `a/b` that succeeded after `calls`. */
const runOf = (...calls: Events[]): EndedRun => ({
  run: { status: "succeeded" },
  events: [
    { type: "started", invocationId: "r", name: "a/b", input: { value: { id: 1 } }, ...typescript },
    ...calls.flat(),
    { type: "finished", invocationId: "r", ...ok({ done: true }) },
    { type: "ended", status: "succeeded" },
  ],
});

/** What a run records, and the warnings. */
function record(run: EndedRun) {
  const warnings: string[] = [];
  const recorded = recordedCase(run, line => warnings.push(line));
  return { recorded, warnings };
}

test("a task that ran records its calls, and an answered call or a prompt task its answer alone", () => {
  const run = runOf(
    call({ id: "t", name: "x/ts", input: {} }, typescript, ok({ ran: 1 })),
    call({ id: "k", parent: "t", name: "kv/get", input: { k: 1 } }, { driver: "host", mode: "pinned" }, ok({ v: 1 })),
    call({ id: "p", name: "x/classify", input: { m: 1 } }, inference, ok({ c: 1 })),
    call({ id: "u", parent: "p", name: "y/lookup", input: {} }, http, ok({ under: 1 })),
    call({ id: "m", name: "x/fixed", input: {} }, { ...typescript, mode: "mocked" }, ok({ z: 1 })),
  );
  expect(record(run)).toEqual({
    recorded: {
      case: {
        input: { id: 1 },
        live: [],
        answers: {
          "kv/get": [{ input: { k: 1 }, output: { v: 1 } }],
          "x/classify": [{ input: { m: 1 }, output: { c: 1 } }],
          "x/fixed": [{ input: {}, output: { z: 1 } }],
        },
        expect: { done: true },
      },
    },
    warnings: [],
  });
});

test("an input is answered once, with the first output, and a warning says when a later one differed", () => {
  const run = runOf(
    call({ id: "1", name: "crm/get", input: { a: 1, n: 0 } }, http, ok({ x: 1 })),
    call({ id: "2", name: "crm/get", input: { n: -0, a: 1 } }, http, ok({ x: 1 })),
    call({ id: "3", name: "crm/get", input: { a: 1, n: 0 } }, http, ok({ x: 1 })),
    call({ id: "4", name: "crm/get", input: { a: 1, n: 0 } }, http, ok({ x: 2 })),
  );
  const { recorded, warnings } = record(run);
  expect(recorded).toMatchObject({
    case: { answers: { "crm/get": [{ input: { a: 1, n: 0 }, output: { x: 1 } }] } },
  });
  expect(warnings).toEqual([
    'Warning: "crm/get" answered one input differently in two calls, and the case answers both with the first',
  ]);
});

test("a failed call is left out with a warning, which says when a call of an equal input answers it", () => {
  const run = runOf(
    call({ id: "1", name: "crm/put", input: { id: 1 } }, http, failed),
    call({ id: "2", name: "crm/put", input: { id: 1 } }, http, ok({ put: true })),
    call({ id: "3", name: "crm/put", input: { id: 2 } }, http, failed),
  );
  const { recorded, warnings } = record(run);
  expect(recorded).toMatchObject({
    case: { answers: { "crm/put": [{ input: { id: 1 }, output: { put: true } }] } },
  });
  expect(warnings).toEqual([
    'Warning: a call of "crm/put" failed, and the case answers it with the output of a call of an equal input',
    'Warning: a call of "crm/put" failed, and the case holds no answer for it',
  ]);
});

test("a target may be named as a property of every object, such as constructor", () => {
  const run = runOf(
    call({ id: "1", name: "constructor", input: { m: 1 } }, inference, ok({ c: 1 })),
    call({ id: "2", name: "toString", input: { m: 2 } }, inference, ok({ c: 2 })),
  );
  const { recorded } = record(run);
  expect("case" in recorded && Object.entries(recorded.case.answers)).toEqual([
    ["constructor", [{ input: { m: 1 }, output: { c: 1 } }]],
    ["toString", [{ input: { m: 2 }, output: { c: 2 } }]],
  ]);
});

const redacted = { status: "succeeded", output: {} };

test.each<[string, EndedRun]>([
  ["whose end was lost", { ...runOf(), incompleteTail: true }],
  ["without a root call", { run: { status: "succeeded" }, events: [] }],
  [
    "whose first call has a parent",
    {
      ...runOf(),
      events: runOf().events.map(event => (event.type === "started" ? { ...event, parentId: "p" } : event)),
    },
  ],
  ["with a redacted answer", runOf(call({ id: "1", name: "crm/get", input: {} }, http, redacted))],
  [
    "with a redacted root output",
    { ...runOf(), events: runOf().events.map(event => (event.type === "finished" ? { ...event, output: {} } : event)) },
  ],
])("a trace %s makes no case and says why", (_, run) => {
  expect(record(run).recorded).toEqual({ fault: "The trace does not hold the inputs and outputs a case needs" });
});
