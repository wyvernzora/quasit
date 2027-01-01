import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { toastMs, toastTimer } from "../../src/controls/toast-timer.js";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test("a toast closes by itself 8 seconds after it is shown", () => {
  expect(toastMs).toBe(8000);
  const close = vi.fn();
  toastTimer(close).shown();
  vi.advanceTimersByTime(7999);
  expect(close).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(close).toHaveBeenCalledTimes(1);
});

test("the pointer over a toast holds it open, and a fresh 8 seconds start once it leaves", () => {
  const close = vi.fn();
  const timer = toastTimer(close);
  timer.shown();
  vi.advanceTimersByTime(7000);
  timer.holdOpen("pointer", true);
  vi.advanceTimersByTime(60_000);
  expect(close).not.toHaveBeenCalled();
  timer.holdOpen("pointer", false);
  vi.advanceTimersByTime(7999);
  expect(close).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(close).toHaveBeenCalledTimes(1);
});
