import { expect, test } from "vitest";

import { ToAccept } from "../../src/review/to-accept.js";
import { markup, textOf } from "../support/markup.js";
import { itemOf } from "../support/review-server.js";

const shown = (items: readonly string[], notRequired: number) => {
  const html = markup(ToAccept, {
    ...{ required: items.map(itemOf), notRequired, blocked: undefined, accepted: new Set<string>(), error: undefined },
    names: { task: String, case: String, automation: String, connection: String },
  });
  return { text: textOf(html).trim(), boxes: html.split('type="checkbox"').length - 1 };
};

test("tells of the tools that nobody has to accept, without a box", () => {
  const many = "3 tools of tasks that do not change could not be asked either.";
  expect(shown(["a"], 3)).toEqual({ text: expect.stringContaining(many) as string, boxes: 1 });
  expect(shown([], 3)).toEqual({ text: many, boxes: 0 });
  expect(shown([], 1).text).toBe("1 tool of a task that does not change could not be asked either.");
  expect(shown(["a"], 0).text).not.toContain("either");
});
