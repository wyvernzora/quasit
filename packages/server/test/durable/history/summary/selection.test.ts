import { StatusString } from "@dbos-inc/dbos-sdk";
import { expect, it } from "vitest";

import {
  classifiedStatuses,
  classify,
  type ClassifiedStatus,
} from "../../../../dist/durable/history/summary/classification.js";
import { classifiedPage } from "../../../../dist/durable/history/summary/page.js";
import { selectionFor, unfinishedStatuses } from "../../../../dist/durable/history/summary/selection.js";
import type { RunsAsked } from "../../../../dist/runs/filter.js";

import { mark, metadata, noFacts } from "./runs.js";

const facts = {
  stops: new Map([["asked", "operator"] as const, ["late", "deadline"] as const]),
  skips: new Map([["skipped", "still running"]]),
};

/** A run of each status, one that the library does not know included, with and without each fact. */
const runs = [...Object.keys(StatusString), "UNKNOWN"].flatMap(status =>
  ["plain", "asked", "late", "skipped"].flatMap(id => [
    metadata(id, { status }),
    metadata(id, { status, interruption: mark }),
  ]),
);

it("selects every run that is classified as the status asked for", () => {
  const seen = new Set<ClassifiedStatus>();
  for (const run of runs) {
    const { status } = classify(run, facts);
    seen.add(status);
    const { statuses } = selectionFor({}, status);
    if (statuses) {
      expect(statuses, status).toContain(run.status);
    }
  }
  expect([...seen].sort()).toEqual([...classifiedStatuses].sort());
});

it("leaves out what no run of the status asked for can have", () => {
  const { statuses } = selectionFor({}, "succeeded");
  expect(statuses).toEqual(["SUCCESS"]);
  expect(selectionFor({})).toEqual({ attributes: {} });
});

it("knows every status that the library gives a run which has not ended", () => {
  const ended = ["SUCCESS", "ERROR", "MAX_RECOVERY_ATTEMPTS_EXCEEDED", "CANCELLED"];
  const unfinished = Object.keys(StatusString).filter(status => !ended.includes(status));
  expect([...unfinishedStatuses].sort()).toEqual(unfinished.sort());
});

it.each<RunsAsked>([
  { task: "echo" },
  { task: "" },
  { test: "true" },
  { test: "false" },
  { workflow: "w" },
  { origin: "trigger" },
  { task: "echo", test: "true", workflow: "w", origin: "trigger" },
])("selects every run that %j keeps", asked => {
  const labels = [
    {},
    { task: "echo" },
    { task: "echo", test: false },
    { task: "", test: true },
    { workflowId: "w", workflowName: "W", origin: "trigger" },
    { task: "echo", test: true, workflowId: "w", workflowName: "W", origin: "trigger" },
  ];
  const { attributes = {} } = selectionFor(asked);
  const page = { runs: labels.map((given, index) => metadata(String(index), { attributes: given })) };
  const { runs: kept } = classifiedPage(page, noFacts, { limit: 10, asked });
  expect(kept).not.toEqual([]);
  for (const { id } of kept) {
    expect(labels[Number(id)]).toMatchObject(attributes);
  }
});

it.each(["task", "workflow", "origin"])("refuses a %s that the database cannot hold", name => {
  expect(() => selectionFor({ [name]: "a\0" })).toThrow("not valid text");
  expect(() => selectionFor({ [name]: "\ud800" })).toThrow("not valid text");
});
