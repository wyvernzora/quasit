import { expect, it } from "vitest";

import type { JsonObject } from "@quasit/core";

import { encodeJson } from "../../../dist/durable/encode-json.js";
import {
  admitted,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  outline,
  recordedStep,
  scriptOf,
  startRun,
} from "../../support/durable/hosted.ts";
import { repository } from "../../support/ref-workspace.js";

const fixes = "with: { filter: { zero: -0, one: 1 }, limit: 2 }";
/** What the sandbox tells of each end: the sign of its zero and the order of its fields. */
const script = `
  const told = async (call: Promise<any>) => {
    const end = await call.catch(() => ({ zero: 1, refused: true }));
    return [Object.keys(end).join(" "), Object.is(end.zero, -0) ? "-0" : String(end.zero)];
  };
  const plus = { query: { b: [0, -0], a: null } };
  const swapped = { query: { a: null, b: [0, -0] } };
  const minus = { query: { b: [-0, -0], a: null } };
  return { ends: [await told(tools.find(plus)), await told(tools.find(swapped)), await told(tools.find(minus)),
    await told(tools.miss(plus)), await told(tools.miss(minus))] };`;
const files = {
  ...scriptOf("jobs/root", "return tools.step({});", { step: "jobs/step" }),
  ...scriptOf("jobs/step", script, { find: ["desk/find", fixes], miss: ["desk/miss", fixes] }),
};

/** What the tool would be sent for the first call: the task's fields, and then the binding's. */
const received = { query: { b: [0, -0], a: null }, filter: { zero: -0, one: 1 }, limit: 2 };
const pinned = { input: received, output: { z: 1, zero: -0 } };
const fixed = { output: { zero: 0, fixed: true } };
const answers = { "desk/find": [fixed, pinned], "desk/miss": [pinned] };

it("a recorded answer is for the very input of its call, through the sandbox and the records", async () => {
  const stored = await hostedDatabase();
  const run = await admitted(stored, await repository(files), { test: { answers } });
  const server = await hostedProcess(stored.database);
  await startRun(server, run);
  const byPin = ["z zero", "-0"];
  const byFixed = ["zero fixed", "0"];
  await expect(hostedOutput(server, run.id)).resolves.toEqual({
    ends: [byPin, byFixed, byFixed, byPin, ["zero refused", "1"]],
  });

  // Each call has an open and a result, after the listing and two steps each of the root and the task.
  const opens = [5, 7, 9, 11, 13];
  const steps = opens.map(async (step, index) => {
    const path = `0/0/${String(index)}`;
    const open = await recordedStep(stored.database, run.id, step, { kind: "open", path });
    const result = await recordedStep(stored.database, run.id, step + 1, { kind: "result", path });
    const output = result.status === "succeeded" ? encodeJson(result.output, Infinity) : undefined;
    return { mode: open.mode, input: textOf(open.input as JsonObject), output, charged: result.chargedBytes };
  });
  const ends = await Promise.all(steps);
  expect(ends.map(({ mode }) => mode)).toEqual(["pinned", "mocked", "mocked", "pinned", "refused"]);
  expect(ends[0]?.input).toBe(textOf(received));
  expect(ends.slice(0, 4).map(({ output }) => output)).toEqual(
    [pinned, fixed, fixed, pinned].map(({ output }) => textOf(output)),
  );
  // Core counts bytes as `JSON.stringify` writes them, and a refusal by the text that its caller reads.
  const bytes = [pinned, fixed, fixed, pinned].map(({ output }) => JSON.stringify(output).length);
  const refusal = "Refused in a test run. Name it in live or give it an answer: desk/miss";
  expect(ends.map(({ charged }) => charged)).toEqual([...bytes, refusal.length]);
  expect(await outline(stored.database, run.id)).toHaveLength(17);
});

const textOf = (value: JsonObject) => encodeJson(value, Infinity);
