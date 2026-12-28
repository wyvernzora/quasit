import { expect, test, vi } from "vitest";
import {
  fauxAssistantMessage as message,
  fauxToolCall as call,
  getCurrentTools,
  type Context,
} from "@earendil-works/pi-ai";

import { codes, type DriverEvent } from "@quasit/core";

import { SUBMIT } from "../../src/index.js";
import { setup } from "../support/fixture.js";
import {
  answer,
  classifier,
  engineFor,
  lookup,
  output,
  payload,
  read,
  reader,
  submit,
  query,
  withLookup,
} from "../support/engine.js";

test("only the granted alias reaches policy and only a clean submission finishes classification", async () => {
  const { provider, runtime } = await setup({ limits: { maxCorrections: 3 } });
  const execute = vi.fn(() => Promise.resolve({ policy: "verified-order" }));
  const route = vi.fn(() => Promise.resolve({}));
  const engine = engineFor(
    runtime,
    [withLookup],
    [
      { contract: reader, execute },
      { contract: { ...reader, name: "route" }, execute: route },
    ],
  );
  const contexts: Context[] = [];
  provider.setResponses([
    ctx => {
      contexts.push(ctx);
      return message(call("route", { count: 1 }));
    },
    message(call("lookup", { count: "1" })),
    message([call("lookup", { count: 2 }), call(SUBMIT, answer)]),
    read(),
    ctx => {
      contexts.push(ctx);
      return message('{"category":"general"}');
    },
    message(call(SUBMIT, { category: "order", extra: true })),
    submit(),
    ctx => {
      contexts.push(ctx);
      return submit();
    },
  ]);
  const events: DriverEvent[] = [];
  await expect(engine.invoke("classify", query, { onEvent: event => events.push(event) })).resolves.toMatchObject({
    output: answer,
  });
  expect(route).not.toHaveBeenCalled();
  expect(execute).toHaveBeenCalledExactlyOnceWith({ count: 1 }, expect.any(AbortSignal));
  const messages = contexts[0]?.messages ?? [];
  expect(messages[0]?.role).toBe("system");
  expect(messages[0]?.content).toContain(payload.instructions);
  expect(JSON.stringify(messages[0])).not.toContain(query.message);
  expect(JSON.stringify(messages.at(-1))).toContain(query.message);
  expect(getCurrentTools(messages)).toMatchObject([
    { name: lookup.alias, description: reader.description, parameters: reader.input },
    { name: SUBMIT, parameters: output },
  ]);
  expect(JSON.stringify(contexts[1]?.messages.at(-1))).toContain("verified-order");
  expect(events.filter(event => event.type === "retry").map(event => event.reason)).toEqual([
    "batch",
    "missing",
    "validation",
  ]);
  expect(
    events
      .filter(event => event.type === "progress")
      .map(event => event.text)
      .join(""),
  ).toContain("general");
  await expect(engine.invoke("classify", { message: "Next" })).resolves.toMatchObject({ output: answer });
  expect(JSON.stringify(contexts[2]?.messages)).not.toMatch(/Find order|verified-order/);
  expect(runtime.stats()).toMatchObject({ active: 0, opened: 2, closed: 2 });
  await engine.close();
  await expect(runtime.createSession(payload)).rejects.toMatchObject({ code: codes.closed });
});

test("invalid input and unreviewed model or tool settings fail before inference", async () => {
  const { provider, runtime } = await setup();
  const engine = engineFor(runtime);
  await expect(engine.invoke("classify", { message: 1 })).rejects.toMatchObject({ code: codes.invalid });
  for (const [settings, code] of [
    [{ ...payload, instructions: " " }, codes.invalid],
    [{ ...payload, tools: "route" }, codes.invalid],
    [{ ...payload, model: "other/model" }, codes.unavailable],
    [{ ...payload, reasoningEffort: "high" }, codes.unavailable],
  ] as const) {
    const task = { ...classifier, artifact: { version: 1, payload: settings } };
    await expect(engineFor(runtime, [task]).invoke("classify", query)).rejects.toMatchObject({ code });
  }
  expect(provider.state.callCount).toBe(0);
  expect(runtime.stats()).toMatchObject({ active: 0, opened: 0 });
});

test("a missing submission exhausts corrections without accepting valid-looking JSON", async () => {
  const { provider, runtime } = await setup({ limits: { maxCorrections: 0 } });
  provider.setResponses([message(JSON.stringify(answer))]);
  await expect(engineFor(runtime).invoke("classify", query)).rejects.toMatchObject({ code: codes.structured });
  expect(runtime.stats()).toMatchObject({ active: 0, closed: 1 });
});
