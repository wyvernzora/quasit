import { onTestFinished, expect, test } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { createEngine, inMemoryCatalog, inMemoryRunStore, type TestPlan } from "@quasit/core";

import { setup } from "../support/fixture.js";
import { answer, classifier, payload, query, submit } from "../support/classifier.js";

/** An inference task that hands its input to the classifier, a nested inference task, and submits its answer. */
const triage = {
  revision: "t1",
  artifact: { version: 1, payload: { ...payload, instructions: "Ask the classifier." } },
  manifest: {
    ...classifier.manifest,
    name: "triage",
    description: "Triage ticket",
    tools: [{ alias: "classify", target: "classify" }],
  },
};

/** An engine over triage with conversation capture set as given, which counts the messages each task recorded. */
async function engineWith(captureConversation: boolean) {
  const { provider, runtime } = await setup();
  const store = inMemoryRunStore();
  const engine = createEngine({
    tasks: inMemoryCatalog([triage, classifier]),
    drivers: { inference: runtime },
    history: { store, captureConversation, canRead: () => true },
    policy: () => true,
  });
  onTestFinished(() => engine.close());
  /** Run triage, a test run with the plan when one is given. */
  return async (test?: TestPlan) => {
    const ran = test?.answers ? [] : [submit()];
    provider.setResponses([message(call("classify", query)), ...ran, submit()]);
    const { runId, output } = await engine.invoke("triage", query, test && { test });
    expect(output).toEqual(answer);
    const events = (await store.read(runId))?.events ?? [];
    const names = new Map(
      events.flatMap(event => (event.type === "started" ? [[event.invocationId, event.name]] : [])),
    );
    const count = (name: string) =>
      events.filter(event => event.type === "message" && names.get(event.invocationId) === name).length;
    return { triage: count("triage"), classify: count("classify") };
  };
}

const messages = async (captureConversation: boolean, test?: TestPlan) => (await engineWith(captureConversation))(test);

test("with capture off, a test run records every conversation, nested ones too, and a normal run none", async () => {
  const tested = await messages(false, {});
  expect(tested.triage).toBeGreaterThan(0);
  expect(tested.classify).toBeGreaterThan(0);
  expect(await messages(false)).toEqual({ triage: 0, classify: 0 });
});

test("with capture on, a test run and a normal run both record every conversation", async () => {
  for (const counts of [await messages(true, {}), await messages(true)]) {
    expect(counts.triage).toBeGreaterThan(0);
    expect(counts.classify).toBeGreaterThan(0);
  }
});

test("an answered inference task of a test run records no conversation, since it never ran", async () => {
  const counts = await messages(false, { answers: { classify: [{ output: answer }] } });
  expect(counts.triage).toBeGreaterThan(0);
  expect(counts.classify).toBe(0);
});

test("with capture off, a normal run after a test run on the same engine records no conversation", async () => {
  const run = await engineWith(false);
  expect((await run({})).classify).toBeGreaterThan(0);
  expect(await run()).toEqual({ triage: 0, classify: 0 });
});
