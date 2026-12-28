import { expect, test } from "vitest";

import { guardLeave } from "../../src/shell/leave-guard.js";

const leave = (target: EventTarget) => {
  const event = new Event("beforeunload", { cancelable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

test("closing the page asks first only while a change is being saved", () => {
  const target = new EventTarget();
  expect(leave(target)).toBe(false);
  guardLeave(true, target);
  guardLeave(true, target);
  expect(leave(target)).toBe(true);
  guardLeave(false, target);
  expect(leave(target)).toBe(false);
});
