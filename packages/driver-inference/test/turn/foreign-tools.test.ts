import { expect, test, vi } from "vitest";
import {
  fauxAssistantMessage as message,
  fauxToolCall as call,
  getCurrentTools,
  type Context,
} from "@earendil-works/pi-ai";

import { codes, type HostTool } from "@quasit/core";

import type { Tool } from "../../src/driver/contract.js";
import { SUBMIT } from "../../src/index.js";
import { config, setup, tool } from "../support/fixture.js";
import { answer, lookup, query, reader, submit, withLookup } from "../support/classifier.js";
import { evaluatorFor } from "../support/evaluation.js";

const inputSchema = {
  type: "object",
  $defs: { id: { type: "integer", minimum: 1 } },
  properties: { target: { anyOf: [{ $ref: "#/$defs/id" }, { type: "string", pattern: "^ord-" }] } },
  required: ["target"],
  additionalProperties: false,
};
const contract = { ...reader, input: inputSchema };

test("an inference task calls a foreign tool and gets validation feedback for bad arguments", async () => {
  const { provider, runtime } = await setup();
  const execute = vi.fn<HostTool["execute"]>(() => Promise.resolve({ policy: "verified-order" }));
  const { evaluate } = evaluatorFor(runtime, [withLookup], [{ contract, schemaTier: "foreign", execute }]);
  const contexts: Context[] = [];
  provider.setResponses([
    ctx => {
      contexts.push(ctx);
      return message(call(lookup.alias, { target: "7" }));
    },
    ctx => {
      contexts.push(ctx);
      return message(call(lookup.alias, { target: 7 }));
    },
    submit(),
  ]);
  await expect(evaluate("classify", query)).resolves.toEqual(answer);
  expect(execute).toHaveBeenCalledExactlyOnceWith({ target: 7 }, expect.any(AbortSignal));
  // Pi receives the schema verbatim and without constrained sampling, so no provider converts it to strict mode.
  const declared = getCurrentTools(contexts[0]?.messages ?? []).find(item => item.name === lookup.alias);
  expect(declared).toStrictEqual({ name: lookup.alias, description: reader.description, parameters: inputSchema });
  expect(contexts[1]?.messages.at(-1)).toMatchObject({ role: "toolResult", toolName: lookup.alias, isError: true });
  expect(JSON.stringify(contexts[1]?.messages.at(-1))).toContain("/target must be integer");
});

test("an inference task bound to an undeclared foreign schema fails before inference", async () => {
  const { provider, runtime } = await setup();
  const execute = vi.fn<HostTool["execute"]>(() => Promise.resolve({}));
  const { evaluate } = evaluatorFor(runtime, [withLookup], [{ contract, execute }]);
  await expect(evaluate("classify", query)).rejects.toMatchObject({ code: codes.invalid });
  expect(provider.state.callCount).toBe(0);
  expect(runtime.stats()).toMatchObject({ opened: 0 });
});

test("direct sessions compile a tool's schema under its declared tier", async () => {
  const { provider, runtime } = await setup();
  const execute = vi.fn<Tool["execute"]>(() => "ok");
  const foreign: Tool = { ...tool(execute), inputSchema, schemaTier: "foreign" };
  const strict = runtime.createSession({ ...config, tools: [{ ...foreign, schemaTier: "strict" }] });
  await expect(strict).rejects.toMatchObject({ code: codes.invalid });
  await expect(strict).rejects.toThrow("Unsupported keyword at /tools/0/inputSchema/$defs");
  provider.setResponses([
    message(call("lookup", { target: 0 })),
    message(call("lookup", { target: "ord-1" })),
    message(call(SUBMIT, { done: true })),
  ]);
  const result = await runtime.run({ ...config, tools: [foreign], prompt: "go", outputSchema: { type: "object" } });
  expect(result).toMatchObject({ type: "structured", output: { done: true } });
  expect(execute).toHaveBeenCalledExactlyOnceWith({ target: "ord-1" }, expect.anything());
});
