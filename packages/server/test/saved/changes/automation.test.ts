import { expect, it } from "vitest";

import {
  type EffectiveAutomation,
  type Executable,
  type PollProducer,
  automationChange,
} from "../../../src/saved/changes/automation.js";

const whole = (digest: string): Executable => ({ state: "whole", digest });

const poll: PollProducer = {
  kind: "poll",
  taskId: "source",
  everyMs: 60_000,
  settings: { limit: 0, label: "new" },
  closure: whole("source-a"),
};

const polled: EffectiveAutomation = {
  id: "automation",
  enabled: true,
  taskId: "target",
  closure: whole("target-a"),
  producer: poll,
  input: { offset: 0, note: "x" },
  overlap: false,
  authority: "granted",
};

const scheduled: EffectiveAutomation = {
  ...polled,
  producer: { kind: "schedule", cron: "0 8 * * *", timezone: "UTC" },
};

type Activations = readonly (EffectiveAutomation | undefined)[];

/** What each activation changes against the one before it. */
const consecutive = (activations: Activations) =>
  activations.slice(1).map((next, index) => automationChange(activations[index], next));

const neither = { action: false, timer: false };
const actionOnly = { action: true, timer: false };
const timerOnly = { action: false, timer: true };
const both = { action: true, timer: true };

it.each([polled, scheduled])("advances the timer alone as a $producer.kind automation is switched", automation => {
  const disabled = { ...automation, enabled: false };
  expect(consecutive([automation, disabled, automation])).toEqual([timerOnly, timerOnly]);
});

it.each<[string, EffectiveAutomation]>([
  ["the target's body", { ...polled, closure: whole("target-b") }],
  ["the source's body", { ...polled, producer: { ...poll, closure: whole("source-b") } }],
  ["a grant", { ...polled, authority: "revoked" }],
])("advances the action alone when %s changes and again when it is as before", (_, changed) => {
  expect(consecutive([polled, changed, polled])).toEqual([actionOnly, actionOnly]);
});

it.each(["missing", "broken"] as const)(
  "advances the action alone as a task is %s and again as it is repaired",
  state => {
    const closure: Executable = { state };
    const withoutTarget = { ...polled, closure };
    const withoutSource = { ...polled, producer: { ...poll, closure } };
    for (const without of [withoutTarget, withoutSource]) {
      expect(consecutive([polled, without, without, polled])).toEqual([actionOnly, neither, actionOnly]);
    }
  },
);

it("tells a missing task from a broken one", () => {
  const missing: EffectiveAutomation = { ...polled, closure: { state: "missing" } };
  expect(automationChange(missing, { ...polled, closure: { state: "broken" } })).toEqual(actionOnly);
});

it.each<[string, Activations]>([
  ["is created", [undefined, polled]],
  ["is removed", [polled, undefined]],
  ["gives way to another", [polled, { ...polled, id: "other" }]],
  ["is retargeted", [polled, { ...polled, taskId: "other" }]],
  ["is retargeted as it is switched off", [polled, { ...polled, taskId: "other", enabled: false }]],
  ["gets another kind of producer", [polled, scheduled]],
  ["gets another source", [polled, { ...polled, producer: { ...poll, taskId: "other" } }]],
  ["gets another interval", [polled, { ...polled, producer: { ...poll, everyMs: 1000 } }]],
  ["gets other source settings", [polled, { ...polled, producer: { ...poll, settings: { limit: -0, label: "new" } } }]],
  [
    "gets another expression",
    [scheduled, { ...scheduled, producer: { kind: "schedule", cron: "0 9 * * *", timezone: "UTC" } }],
  ],
  [
    "gets another time zone",
    [scheduled, { ...scheduled, producer: { kind: "schedule", cron: "0 8 * * *", timezone: "Asia/Tokyo" } }],
  ],
])("advances both when an automation %s", (_, activations) => {
  expect(consecutive(activations)).toEqual([both]);
});

it.each([
  ["overlap", { overlap: true }],
  ["a fixed value", { input: { offset: 1, note: "x" } }],
  ["the sign of a zero", { input: { offset: -0, note: "x" } }],
  ["the order of keys", { input: { note: "x", offset: 0 } }],
])("advances the action alone when %s changes", (_, change) => {
  expect(automationChange(polled, { ...polled, ...change })).toEqual(actionOnly);
});

it.each([
  ["a new name", { name: "Renamed" }],
  ["an unrelated publication", { activation: "next" }],
  ["a new credential of the same account", { credentialVersion: 2 }],
])("advances neither on %s", (_, unrelated) => {
  expect(automationChange(polled, { ...structuredClone(polled), ...unrelated })).toEqual(neither);
});

it("advances neither for an automation that exists on neither side", () => {
  expect(automationChange(undefined, undefined)).toEqual(neither);
});
