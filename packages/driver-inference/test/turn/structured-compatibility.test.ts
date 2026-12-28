import { assert, describe, expect, test } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call, type Context } from "@earendil-works/pi-ai";

import { codes, type JsonObject } from "@quasit/core";

import { SUBMIT } from "../../src/index.js";
import { config, setup } from "../support/fixture.js";

import classification from "./structured-output/classification.json" with { type: "json" };
import decisions from "./structured-output/decisions.json" with { type: "json" };
import identifiers from "./structured-output/identifiers.json" with { type: "json" };

interface OutputFixture {
  name: string;
  schema: JsonObject;
  valid: JsonObject;
  invalid: { name: string; path: string; value: JsonObject }[];
}

const fixtures: OutputFixture[] = [classification, decisions, identifiers];

// Keep the expected value independent of any mutations to the provider's arguments.
function submit(value: JsonObject) {
  return message(call(SUBMIT, structuredClone(value)));
}

for (const { name, schema, valid, invalid } of fixtures) {
  describe(name, () => {
    const request = { ...config, prompt: "Submit the result", outputSchema: schema };

    test("returns the submitted object unchanged without another model request", async () => {
      const { runtime, provider } = await setup();
      provider.setResponses([submit(valid), message("unexpected continuation")]);
      const result = await runtime.run({ ...request, maxCorrections: 0 });
      assert(result.type === "structured");
      expect(result.output).toStrictEqual(valid);
      expect(provider.state.callCount).toBe(1);
    });

    test("corrects each invalid submission in the same turn with its path", async () => {
      const { runtime, provider } = await setup({ limits: { maxCorrections: invalid.length } });
      const feedback: unknown[] = [];
      provider.setResponses([
        submit(invalid[0]?.value ?? {}),
        ...[...invalid.slice(1).map(({ value }) => value), valid].map(next => (context: Context) => {
          feedback.push(context.messages.at(-1));
          return submit(next);
        }),
      ]);
      const result = await runtime.run({ ...request, maxCorrections: invalid.length });
      expect(feedback).toHaveLength(invalid.length);
      for (const [index, { path }] of invalid.entries()) {
        expect(feedback[index]).toMatchObject({ role: "toolResult", toolName: SUBMIT, isError: true });
        expect(feedback[index]).toHaveProperty("content.0.text", expect.stringContaining(path));
      }
      assert(result.type === "structured");
      expect(result.output).toStrictEqual(valid);
      expect(runtime.stats()).toMatchObject({
        opened: 1,
        completed: 1,
        active: 0,
        retries: { validation: invalid.length },
      });
    });
  });
}

test("missing and invalid submissions share one correction budget", async () => {
  const { runtime, provider } = await setup();
  provider.setResponses([message("Still working"), submit({}), submit(classification.valid)]);
  const request = { ...config, prompt: "Submit the result", outputSchema: classification.schema, maxCorrections: 1 };
  await expect(runtime.run(request)).rejects.toMatchObject({ code: codes.structured });
  expect(provider.state.callCount).toBe(2);
  expect(runtime.stats()).toMatchObject({ active: 0, completed: 0, failed: 1, retries: { missing: 1 } });
});
