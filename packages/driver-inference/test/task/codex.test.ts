import { expect, onTestFinished, test, vi } from "vitest";

import type { TokenUsage } from "@quasit/core";

import { openInferenceDriver } from "../../src/driver/create.js";
import { SUBMIT } from "../../src/index.js";
import { config, credentials } from "../support/codex/runtime.js";
import { answer, classifier, meter, output, payload, query } from "../support/classifier.js";
import { evaluatorFor } from "../support/evaluation.js";

function submission() {
  const item = {
    type: "function_call",
    name: SUBMIT,
    id: "fc_1",
    call_id: "call_1",
    arguments: JSON.stringify(answer),
  };
  const events = [
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "resp_1", status: "completed", output: [item] } },
  ];
  return new Response(events.map(event => "data: " + JSON.stringify(event) + "\n\n").join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

test("Codex dispatches a task once over SSE while direct jobs retain WebSocket fallback", async () => {
  const store = credentials();
  store.save("initial");
  const steps: string[] = [];
  class DroppedSocket extends EventTarget {
    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event("open")));
    }
    send(body: string) {
      steps.push((JSON.parse(body) as { type: string }).type);
      queueMicrotask(() => {
        this.close();
      });
    }
    close() {
      this.dispatchEvent(new Event("close"));
    }
  }
  vi.stubGlobal("WebSocket", DroppedSocket);
  vi.stubGlobal("fetch", () => {
    steps.push("SSE");
    return Promise.resolve(submission());
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const runtime = await openInferenceDriver({ models: [config.model], authPath: store.authPath });
  const inference = meter(runtime, () => steps.push("reserve"));
  const task = { ...classifier, artifact: { version: 1, payload: { ...payload, ...config } } };
  const { evaluate } = evaluatorFor(inference, [task]);
  const usage: TokenUsage[] = [];
  const result = await evaluate("classify", query, {
    onEvent(event) {
      if (event.type === "usage") {
        usage.push(event.usage);
      }
    },
  });
  expect(result).toEqual(answer);
  // The SSE fixture omits usage. Pi fills in all five counters with zero.
  expect(usage).toStrictEqual([{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, complete: true }]);
  expect(steps).toEqual(["reserve", "SSE"]);
  steps.length = 0;
  await expect(runtime.run({ ...config, prompt: "classify", outputSchema: output })).resolves.toMatchObject({
    output: answer,
  });
  expect(steps).toEqual(["response.create", "SSE"]);
});
