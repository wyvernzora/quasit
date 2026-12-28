import { expect, it } from "vitest";

import { trigger } from "@quasit/catalog";
import type { Json } from "@quasit/core";

it("applies the defaults of a trigger, and keeps an interval only when it is given", () => {
  const polled = { source: "support/claim-tickets", every: 60, with: { leaseSeconds: 600 }, overlap: true };
  expect(trigger(polled, "/trigger")).toEqual(polled);
  expect(trigger({ source: "poll", every: 2147483 }, "/trigger")).toEqual({
    source: "poll",
    every: 2147483,
    with: {},
    overlap: false,
  });
  const scheduled = trigger({ source: "schedule", with: { cron: "0 * * * *" } }, "/trigger");
  expect(scheduled).toEqual({ source: "schedule", with: { cron: "0 * * * *" }, overlap: false });
  // A trigger without an interval carries no every key, so the host can tell it from one that has one.
  expect(Object.keys(scheduled)).toEqual(["source", "with", "overlap"]);
});

it.each<[string, Json, string]>([
  ["a null trigger", null, "Expected an object at /trigger"],
  ["a scalar trigger", "x", "Expected an object at /trigger"],
  ["an unknown field", { source: "x", every: 1, cron: "* * * * *" }, "Unknown field in /trigger"],
  ["an id", { id: "fast", source: "x", every: 1 }, "Unknown field in /trigger"],
  ["a missing source", { every: 1 }, "Expected nonempty text at /trigger/source"],
  ["a numeric source", { source: 5, every: 1 }, "Expected nonempty text at /trigger/source"],
  ["an escaping source", { source: "../x", every: 1 }, "Invalid name at /trigger/source"],
  ["a null interval", { source: "x", every: null }, "Expected an integer from 1 to 2147483 at /trigger/every"],
  ["an interval of zero", { source: "x", every: 0 }, "Expected an integer from 1 to 2147483 at /trigger/every"],
  ["a fractional interval", { source: "x", every: 1.5 }, "Expected an integer from 1 to 2147483 at /trigger/every"],
  [
    "an interval too long for a timer",
    { source: "x", every: 2147484 },
    "Expected an integer from 1 to 2147483 at /trigger/every",
  ],
  ["a quoted interval", { source: "x", every: "60" }, "Expected an integer from 1 to 2147483 at /trigger/every"],
  ["settings that are a list", { source: "x", every: 1, with: [1] }, "Expected an object at /trigger/with"],
  ["null settings", { source: "x", every: 1, with: null }, "Expected an object at /trigger/with"],
  ["settings that are text", { source: "x", every: 1, with: "abc" }, "Expected an object at /trigger/with"],
  ["a text overlap flag", { source: "x", every: 1, overlap: "yes" }, "Expected a boolean at /trigger/overlap"],
  ["a null overlap flag", { source: "x", every: 1, overlap: null }, "Expected a boolean at /trigger/overlap"],
])("refuses %s at its path", (_, value, message) => {
  expect(() => trigger(value, "/trigger")).toThrow(new Error(message));
});
