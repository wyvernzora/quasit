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

test("a toast that replaces the one shown gets the whole 8 seconds again", () => {
  const close = vi.fn();
  const timer = toastTimer(close);
  timer.shown();
  vi.advanceTimersByTime(6000);
  timer.shown();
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

test("the focus inside a toast holds it open, also while a replacing toast is shown", () => {
  const close = vi.fn();
  const timer = toastTimer(close);
  timer.shown();
  timer.holdOpen("focus", true);
  timer.shown();
  vi.advanceTimersByTime(60_000);
  expect(close).not.toHaveBeenCalled();
  timer.holdOpen("focus", false);
  vi.advanceTimersByTime(toastMs);
  expect(close).toHaveBeenCalledTimes(1);
});

test("a toast held by both closes only 8 seconds after both have left", () => {
  const close = vi.fn();
  const timer = toastTimer(close);
  timer.shown();
  timer.holdOpen("pointer", true);
  timer.holdOpen("focus", true);
  timer.holdOpen("pointer", false);
  vi.advanceTimersByTime(60_000);
  expect(close).not.toHaveBeenCalled();
  timer.holdOpen("focus", false);
  vi.advanceTimersByTime(7999);
  expect(close).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(close).toHaveBeenCalledTimes(1);
});

test("a dismissed toast does not close again, and holds nothing for the next one", () => {
  const close = vi.fn();
  const timer = toastTimer(close);
  timer.shown();
  timer.holdOpen("pointer", true);
  timer.closed();
  vi.advanceTimersByTime(60_000);
  expect(close).not.toHaveBeenCalled();
  timer.shown();
  vi.advanceTimersByTime(toastMs);
  expect(close).toHaveBeenCalledTimes(1);
});
