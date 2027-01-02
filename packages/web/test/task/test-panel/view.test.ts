import type { KeyboardEvent } from "react";
import { expect, test } from "vitest";

import { runOnKey } from "../../../src/task/test-panel/view.js";

/** Press Enter with a modifier in something that is in a form or not. */
function pressed(isInForm: boolean) {
  const done: string[] = [];
  const event = {
    ...{ key: "Enter", ctrlKey: true, metaKey: false, repeat: false },
    target: { closest: (selector: string) => (isInForm && selector === "form" ? {} : null) },
    preventDefault: () => done.push("prevented"),
  };
  runOnKey(() => done.push("started"))(event as unknown as KeyboardEvent);
  return done;
}

test("the shortcut starts a test, and is left to a form that has a submit of its own", () => {
  expect(pressed(false)).toEqual(["prevented", "started"]);
  expect(pressed(true)).toEqual([]);
});
