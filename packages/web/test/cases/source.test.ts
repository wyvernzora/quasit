import { expect, test } from "vitest";

import { caseSource } from "../../src/cases/source.js";
import { recordedFor } from "../../src/task/test-panel/recorded.js";
import { pinText, takeSource } from "../../src/task/test-panel/pins.js";
import { savedCase } from "../support/saved-draft.js";
import { idOf, rowsOf } from "../support/task-code.js";

const classify = { spelling: "as it was called", target: { kind: "task", id: "id of helpdesk/classify" } } as const;
const gone = {
  spelling: "crm/find_contact",
  target: { kind: "connection", id: "gone", tool: "find_contact" },
} as const;

test("a case opens in the panel with each answer pinned to its target by ID and for its own input, and names the rest", () => {
  const source = caseSource(
    savedCase({
      inputText: '{"ticket":-0}',
      fixtures: [
        { kind: "recorded", link: classify, inputText: '{"a":1}', outputText: '{"b":1}' },
        { kind: "mock", link: classify, outputText: '{"b":2}' },
        { kind: "recorded", link: gone, inputText: "{}", outputText: "{}" },
      ],
    }),
  );
  const rows = rowsOf("helpdesk/triage");
  const { answers, left } = recordedFor(rows, source);
  const id = idOf("helpdesk/classify");
  const pinned = answers.get(id) ?? expect.fail("Nothing is found for its ID");
  expect(pinned.answers).toEqual([{ input: { a: 1 }, output: { b: 1 } }, { output: { b: 2 } }]);
  expect(left).toEqual(["crm/find_contact"]);
  const taken = takeSource(source, answers, new Map());
  expect([taken.input, [...taken.modes]]).toEqual(['{\n  "ticket": -0\n}', [[id, "pinned"]]]);
  expect(pinText(pinned, source.name, rows[0] ?? expect.fail())).toBe(
    "Answers 1 call as recorded in case late. A call with another input gets b: 2.",
  );
});
