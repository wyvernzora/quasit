import { expect, test } from "vitest";

import { parseCase } from "@quasit/catalog/case";

test("a case defaults its input to {} and its live targets and answers to none", () => {
  expect(parseCase("{}")).toEqual({ case: { input: {}, live: [], answers: {} } });
  const full = {
    name: "Routes an order",
    input: { id: "T-1" },
    live: ["tickets/get"],
    answers: { "tickets/classify": [{ input: { message: "m" }, output: { category: "order" } }, { output: {} }] },
    expect: { routed: true },
  };
  expect(parseCase(JSON.stringify(full))).toEqual({ case: full });
});

test.each([
  ["not JSON", "{", "Expected JSON"],
  ["a list", "[]", "Expected a JSON object"],
  ["an unknown member", '{"inputs":{}}', 'Unknown member "inputs"'],
  ...[
    ["a name that is no text", 1],
    ["an empty name", ""],
    ["a blank name", " \u3000"],
    ["a name of 121 characters", "é".repeat(121)],
    ["a name with a control character", "a\u0085b"],
  ].map(([what, name]) => [
    String(what),
    JSON.stringify({ name }),
    "Expected name to be a text of 1 to 120 characters, not blank and without control characters",
  ]),
  ["an input that is no object", '{"input":[]}', "Expected input to be an object"],
  ["a live target that is no text", '{"live":[1]}', "Expected live to be a list of targets"],
  [
    "answers that are no map",
    '{"answers":[]}',
    "Expected answers to map each target to a list of { input?, output } objects",
  ],
  [
    "an answer without output",
    '{"answers":{"a/b":[{"input":{}}]}}',
    "Expected answers to map each target to a list of { input?, output } objects",
  ],
  ["an expect that is no object", '{"expect":"routed"}', "Expected expect to be an object"],
  ["a number too large to be finite", '{"expect":{"n":[1e400]}}', "Expected every number to be finite"],
])("a case file holding %s is refused", (_, text, fault) => {
  expect(parseCase(text)).toEqual({ fault });
});

test("a case keeps a name of up to 120 characters", () => {
  // Each of these characters is two code units, and counts as one character.
  const saved = { name: "🚚".repeat(120), input: {}, live: [], answers: {} };
  expect(parseCase(JSON.stringify(saved))).toEqual({ case: saved });
});

/** A case whose input nests `levels` objects, the input itself the first, around a number. */
const nested = (levels: number) => '{"input":' + '{"a":'.repeat(levels) + "1" + "}".repeat(levels) + "}";

test("a case may nest 128 levels below its root and no deeper, however deep, without exhausting the stack", () => {
  expect(parseCase(nested(127))).toMatchObject({ case: { input: { a: {} } } });
  const fault = "Expected at most 128 nested levels";
  expect(parseCase(nested(128))).toEqual({ fault });
  const answered = (levels: number) => parseCase('{"answers":{"a/b":[{"output":' + nested(levels) + "}]}}");
  expect(answered(123)).toMatchObject({ case: { answers: { "a/b": [{ output: { input: { a: {} } } }] } } });
  expect(answered(124)).toEqual({ fault });
  expect(parseCase(nested(6_000))).toEqual({ fault });
  expect(parseCase(nested(1_000_000))).toEqual({ fault });
});
