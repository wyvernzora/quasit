import { expect, test, vi } from "vitest";

import { useFlightFocus, wantFocus } from "../../../src/review/flight/use-focus.js";
import { markup } from "../../support/markup.js";

const { subscribed } = vi.hoisted(() => ({ subscribed: vi.fn<() => void>() }));
vi.mock("react", async original => {
  const react = await original<typeof import("react")>();
  const useSyncExternalStore: typeof react.useSyncExternalStore = (...given) => {
    subscribed();
    return react.useSyncExternalStore(...given);
  };
  return { ...react, useSyncExternalStore };
});

function Title() {
  useFlightFocus("title", { current: null });
  return null;
}

test("calls the same hooks whether the focus is wanted or not, since else the screen breaks after a publish", () => {
  markup(Title, {});
  const unwanted = subscribed.mock.calls.length;
  wantFocus("title");
  markup(Title, {});
  expect(subscribed.mock.calls.length - unwanted).toBe(unwanted);
});
