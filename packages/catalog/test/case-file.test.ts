import { expect, test } from "vitest";

import { caseText, parseCase } from "@quasit/catalog";

test("a case defaults its input to {} and its live targets and answers to none", () => {
  expect(parseCase("{}")).toEqual({ case: { input: {}, live: [], answers: {} } });
  const full = {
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
  ["an input that is no object", '{"input":[]}', "Expected input to be an object"],
  ["a live target that is no text", '{"live":[1]}', "Expected live to be a list of targets"],
  ["live that is no list", '{"live":"a/b"}', "Expected live to be a list of targets"],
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
  [
    "an answer with another member",
    '{"answers":{"a/b":[{"output":{},"mode":"x"}]}}',
    "Expected answers to map each target to a list of { input?, output } objects",
  ],
  [
    "an answer whose input is no object",
    '{"answers":{"a/b":[{"input":1,"output":{}}]}}',
    "Expected answers to map each target to a list of { input?, output } objects",
  ],
  ["an expect that is no object", '{"expect":"routed"}', "Expected expect to be an object"],
  ["a number too large to be finite", '{"expect":{"n":[1e400]}}', "Expected every number to be finite"],
])("a case file holding %s is refused", (_, text, fault) => {
  expect(parseCase(text)).toEqual({ fault });
});

test("a case prints in the format's order without empty members, every object inside as it is, and reads back the same", () => {
  const saved = {
    expect: { b: 1, a: [{ d: 1, c: 2 }] },
    answers: { "z/z": [{ output: { y: 1, x: 2 }, input: { q: 1, p: 2 } }], "a/a": [{ output: {} }] },
    live: [],
    input: { b: 2, a: 1 },
  };
  const text = caseText(saved);
  expect(text).toBe(
    `{
  "input": {
    "b": 2,
    "a": 1
  },
  "answers": {
    "z/z": [
      {
        "output": {
          "y": 1,
          "x": 2
        },
        "input": {
          "q": 1,
          "p": 2
        }
      }
    ],
    "a/a": [
      {
        "output": {}
      }
    ]
  },
  "expect": {
    "b": 1,
    "a": [
      {
        "d": 1,
        "c": 2
      }
    ]
  }
}
`,
  );
  const read = parseCase(text);
  expect(read).toEqual({ case: saved });
  // toEqual ignores the order of keys, so the order is compared as text.
  expect("case" in read && caseText(read.case)).toBe(text);
  expect(caseText({ input: {}, live: ["b", "a"], answers: {} })).toBe(
    '{\n  "input": {},\n  "live": [\n    "b",\n    "a"\n  ]\n}\n',
  );
});
