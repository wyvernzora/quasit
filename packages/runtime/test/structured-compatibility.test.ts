import { assert, describe, expect, test } from "vitest";
import { fauxAssistantMessage as message, fauxToolCall as call } from "@earendil-works/pi-ai";

import { codes, type JsonObject } from "@quasit/client";
import { SUBMIT } from "@quasit/protocol";

import { config, setup } from "./fixture.js";
import classification from "./structured-output/classification.json" with { type: "json" };
import decisions from "./structured-output/decisions.json" with { type: "json" };
import identifiers from "./structured-output/identifiers.json" with { type: "json" };

interface OutputFixture {
  name: string;
  schema: JsonObject;
  valid: JsonObject;
  alternative: JsonObject;
  invalid: { name: string; path: string; value: JsonObject }[];
}

const fixtures: OutputFixture[] = [classification, decisions, identifiers];

// Keep the expected value independent of any mutations to the provider's arguments.
function submit(value: JsonObject) {
  return message(call(SUBMIT, structuredClone(value)));
}

for (const { name, schema, valid, alternative, invalid } of fixtures) {
  describe(name, () => {
    const request = { ...config, prompt: "Submit the result", outputSchema: schema };

    test("returns the submitted object unchanged without another model request", async () => {
      const { client, provider } = await setup();
      provider.setResponses([submit(valid), message("unexpected continuation")]);
      const result = await client.run({ ...request, maxCorrections: 0 });
      assert(result.type === "structured");
      expect(result.output).toStrictEqual(valid);
      expect(provider.state.callCount).toBe(1);
    });

    test.each(invalid)("corrects $name in the same turn", async ({ value, path }) => {
      const { client, provider, server } = await setup();
      let feedback: unknown;
      provider.setResponses([
        submit(value),
        context => {
          feedback = context.messages.at(-1);
          return submit(valid);
        },
      ]);
      const result = await client.run({ ...request, maxCorrections: 1 });
      expect(feedback).toMatchObject({ role: "toolResult", toolName: SUBMIT, isError: true });
      expect(feedback).toHaveProperty("content.0.text", expect.stringContaining(path));
      assert(result.type === "structured");
      expect(result.output).toStrictEqual(valid);
      expect(provider.state.callCount).toBe(2);
      expect(server.stats()).toMatchObject({ opened: 1, completed: 1, active: 0, retries: { validation: 1 } });
    });

    test("valid JSON in narration consumes a correction and cannot complete the turn", async () => {
      const { client, provider, server } = await setup();
      provider.setResponses([message(JSON.stringify(valid)), submit(alternative)]);
      const result = await client.run({ ...request, maxCorrections: 1 });
      expect(provider.state.callCount).toBe(2);
      expect(server.stats().retries.missing).toBe(1);
      assert(result.type === "structured");
      expect(result.output).toStrictEqual(alternative);
    });

    test("missing and invalid submissions share one correction budget", async () => {
      const { client, provider, server } = await setup();
      provider.setResponses([message("Still working"), submit({}), submit(valid)]);
      await expect(client.run({ ...request, maxCorrections: 1 })).rejects.toMatchObject({ code: codes.structured });
      expect(provider.state.callCount).toBe(2);
      expect(server.stats()).toMatchObject({ active: 0, completed: 0, failed: 1, retries: { missing: 1 } });
    });
  });
}
