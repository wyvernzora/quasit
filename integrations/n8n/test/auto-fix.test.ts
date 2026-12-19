import { expect, test, vi } from "vitest";

import { scriptedSubmissions } from "../../../packages/runtime/test/scripted-submissions.js";

import { endpoint } from "./execution-fixture.js";
import { data } from "./fixture.js";
import { langchain, parserExecution, parserNode, realParser } from "./parser-fixture.js";

const schema = {
  type: "object",
  properties: { label: { type: "string", maxLength: 1 } },
  required: ["label"],
  additionalProperties: false,
};
const node = parserNode(schema);
const fixing = { ...node, parameters: { ...node.parameters, autoFix: true } };
const submitted = { label: "📦" };
const fixed = { label: "x" };
const text = JSON.stringify({ output: fixed });
const usage = { input: 5, cacheRead: 1, cacheWrite: 0, output: 2, totalTokens: 8, complete: true };
const workerUsage = { ...usage, inputTokens: 6, outputTokens: 2 };
const usage_metadata = { input_tokens: 13, output_tokens: 4, total_tokens: 17 };
const repairUsage = { complete: true, inputTokens: 13, outputTokens: 4, totalTokens: 17 };

function wrapper() {
  const parse = vi.fn((input: string, _?: undefined, mapError?: (error: Error) => Error) => {
    if (mapError && input.includes("📦")) return Promise.reject(mapError(new Error("too long")));
    return Promise.resolve(JSON.parse(input) as unknown);
  });
  const invoke = vi
    .fn<(input: unknown, config: { signal: AbortSignal }) => Promise<unknown>>()
    .mockResolvedValue({ text, usage_metadata });
  const getSchema = () => schema;
  const parser = {
    parse: vi.fn(),
    getSchema,
    fixPromptTemplate: { inputVariables: ["completion", "instructions", "error"] },
    outputParser: { parse, getSchema },
    getFormatInstructions: () => "format",
    getRetryChain: () => ({ invoke }),
  };
  return { parser, parse, invoke };
}

async function batch(seconds = 120) {
  const server = await endpoint(() => Promise.resolve({ type: "structured", output: submitted, usage }));
  const job = parserExecution(server.port, { options: { timeoutSeconds: seconds } }, fixing);
  const host = wrapper();
  job.context.getInputConnectionData.mockResolvedValue(host.parser);
  return { ...job, ...host, server };
}

test("keeps transformations and validates the transformed value without auto-fix", async () => {
  const server = await endpoint(() => Promise.resolve({ type: "structured", output: submitted, usage }));
  const { context, run } = parserExecution(server.port, {}, node);
  const parse = vi
    .fn()
    .mockResolvedValueOnce({ output: fixed })
    .mockResolvedValueOnce({ output: { label: "overlong" } });
  context.getInputConnectionData.mockResolvedValue({ parse });
  context.continueOnFail = () => true;
  await expect(run()).resolves.toStrictEqual([
    [
      { json: { output: fixed, usage: workerUsage }, pairedItem: { item: 0 } },
      { json: { error: "The parser result does not satisfy the output schema." }, pairedItem: { item: 1 } },
    ],
  ]);
});

test("corrects invalid submissions in-session before a single external repair and reports usage separately", async () => {
  const server = await scriptedSubmissions(data.token, [{ label: "too long" }, submitted, fixed]);
  const { context, run } = parserExecution(server.port, { model: server.model }, fixing);
  const { parser, invoke } = wrapper();
  context.getInputConnectionData.mockResolvedValue(parser);
  const [items] = await run();
  expect(items?.[0]?.json).toMatchObject({ output: fixed, repairUsage, usage: { complete: true } });
  expect(items?.[1]?.json).not.toHaveProperty("repairUsage");
  expect(invoke).toHaveBeenCalledOnce();
  expect(invoke.mock.calls[0]?.[0]).toEqual({
    completion: JSON.stringify({ output: submitted }),
    error: "too long",
    instructions: "format",
  });
  expect(parser.parse).not.toHaveBeenCalled();
  expect(server.calls()).toBe(3);
  expect(server.stats()).toMatchObject({ opened: 2, closed: 2, retries: { validation: 1 } });
});

test("parses text completion repairs without inventing message usage", async () => {
  const { invoke, run, context } = await batch();
  context.continueOnFail = () => true;
  invoke.mockResolvedValueOnce(text).mockResolvedValueOnce(JSON.stringify({ output: { label: "too long" } }));
  await expect(run()).resolves.toStrictEqual([
    [
      { json: { output: fixed, usage: workerUsage, repairUsage: { complete: false } }, pairedItem: { item: 0 } },
      { json: { error: "The parser result does not satisfy the output schema." }, pairedItem: { item: 1 } },
    ],
  ]);
  expect(invoke).toHaveBeenCalledTimes(2);
});

test("does not invent missing or partial repair counts or add them to worker totals", async () => {
  const { invoke, run } = await batch();
  invoke
    .mockResolvedValueOnce({ text })
    .mockResolvedValueOnce({ text, usage_metadata: { input_tokens: 0, output_tokens: -1 } });
  await expect(run()).resolves.toStrictEqual([
    [
      { json: { output: fixed, usage: workerUsage, repairUsage: { complete: false } }, pairedItem: { item: 0 } },
      {
        json: { output: fixed, usage: workerUsage, repairUsage: { complete: false, inputTokens: 0 } },
        pairedItem: { item: 1 },
      },
    ],
  ]);
});

test.each([
  ["model failure", undefined, "could not repair"],
  ["missing content", { content: [] }, "could not repair"],
  ["invalid JSON", { text: "bad" }, "could not repair"],
  ["invalid envelope", { text: JSON.stringify(fixed) }, "does not satisfy"],
  ["invalid value", { text: JSON.stringify({ output: { label: 1 } }) }, "does not satisfy"],
] as const)("rejects %s after one repair without a second session", async (_, response, message) => {
  const { invoke, run, server } = await batch();
  if (response) invoke.mockResolvedValueOnce(response);
  else invoke.mockRejectedValueOnce(new Error(data.token));
  await expect(run()).rejects.toThrow(message);
  expect(invoke).toHaveBeenCalledOnce();
  expect(server.stats()).toMatchObject({ opened: 1, closed: 1 });
});

test("cancellation aborts the repair and discards a late answer even in continue mode", async () => {
  const { invoke, parse, run, controller, context, server } = await batch();
  const started = Promise.withResolvers<AbortSignal>();
  const late = Promise.withResolvers<unknown>();
  invoke.mockImplementationOnce((_, { signal }) => {
    started.resolve(signal);
    return late.promise;
  });
  context.continueOnFail = () => true;
  const job = run();
  const signal = await started.promise;
  controller.abort();
  await expect(job).rejects.toThrow("canceled");
  expect(signal.aborted).toBe(true);
  late.resolve({ text });
  await late.promise;
  expect(parse).toHaveBeenCalledOnce();
  expect(server.stats().opened).toBe(1);
});

test("bounds a stalled repair by the remaining prompt deadline", async () => {
  const { invoke, run } = await batch(1);
  invoke.mockReturnValueOnce(Promise.withResolvers<unknown>().promise);
  await expect(run()).rejects.toThrow("timed out");
  expect(invoke.mock.calls[0]?.[1].signal.aborted).toBe(true);
});

test("rejects unsupported wrappers and mismatched schemas before opening a session", async () => {
  const { parser } = wrapper();
  for (const bad of [
    { parse: vi.fn() },
    { ...parser, getSchema: () => ({}) },
    { ...parser, getRetryChain: () => ({}) },
    { ...parser, fixPromptTemplate: { inputVariables: ["error", "unavailable"] } },
  ]) {
    const { run, context } = parserExecution(0, {}, fixing);
    context.getInputConnectionData.mockResolvedValue(bad);
    await expect(run()).rejects.toThrow("Auto-Fix");
    expect(context.getCredentials).not.toHaveBeenCalled();
  }
});

test.skipIf(!langchain)(
  "uses the real v1.3 wrapper with a scripted LangChain repair and no-op second item",
  async () => {
    // Ajv counts one Unicode code point. The host parser's string length check counts two UTF-16 units.
    const server = await scriptedSubmissions(data.token, [submitted, fixed]);
    const { context, run } = parserExecution(server.port, { model: server.model }, fixing);
    const model = vi
      .fn<(prompt: unknown, config: { signal: AbortSignal }) => unknown>()
      .mockReturnValue({ text, usage_metadata });
    const parser = await realParser(fixing, model);
    context.getInputConnectionData.mockResolvedValue(parser);
    const [items] = await run();
    expect(items?.map(item => item.json.output)).toEqual([fixed, fixed]);
    expect(items?.map(item => item.json.repairUsage)).toEqual([repairUsage, undefined]);
    expect(model).toHaveBeenCalledOnce();
    expect(model.mock.calls[0]?.[1].signal).toBeDefined();
    expect(server.calls()).toBe(2);
  },
);

test("neither narration nor invalid submissions can trigger auto-fix", async () => {
  const server = await scriptedSubmissions(data.token, [text, {}, text]);
  const { context, run } = parserExecution(server.port, { model: server.model }, fixing);
  const { parser, invoke, parse } = wrapper();
  context.getInputConnectionData.mockResolvedValue(parser);
  await expect(run()).rejects.toThrow("exhausted");
  expect(parse).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalled();
  expect(server.calls()).toBe(3);
});

test("cancellation while parsing prevents a late parser failure from starting repair", async () => {
  const { parse, invoke, controller, run } = await batch();
  const started = Promise.withResolvers<() => void>();
  const pending = Promise.withResolvers<unknown>();
  parse.mockImplementationOnce((_text, _callbacks, mapError) => {
    started.resolve(() => {
      pending.reject(mapError?.(new Error("rejected")));
    });
    return pending.promise;
  });
  const job = run();
  const reject = await started.promise;
  controller.abort();
  await expect(job).rejects.toThrow("canceled");
  reject();
  await pending.promise.catch(() => undefined);
  expect(invoke).not.toHaveBeenCalled();
});

test.skipIf(!langchain)("rejects the real wrapper without a connected model before inference", async () => {
  const { context, run } = parserExecution(0, {}, fixing);
  context.getInputConnectionData.mockResolvedValue(await realParser(fixing));
  await expect(run()).rejects.toThrow("Auto-Fix");
  expect(context.getCredentials).not.toHaveBeenCalled();
});

test("cancellation during parser setup ends the batch before worker discovery", async () => {
  const { context, run, controller } = parserExecution(0, {}, fixing);
  context.getInputConnectionData.mockReturnValueOnce(Promise.withResolvers<unknown>().promise);
  const job = run();
  expect(context.getInputConnectionData).toHaveBeenCalledOnce();
  controller.abort();
  await expect(job).rejects.toThrow("canceled");
  expect(context.getCredentials).not.toHaveBeenCalled();
});

test.skipIf(!langchain)(
  "preserves a domain output field through real repair and plain parsing with auto-fix enabled",
  async () => {
    const raw = parserNode({
      type: "object",
      properties: { output: { type: "string", maxLength: 1 } },
      required: ["output"],
    });
    const parserConfig = { ...raw, parameters: { ...raw.parameters, autoFix: true } };
    const server = await scriptedSubmissions(data.token, [{ output: "📦" }, { output: "b", extra: "strip" }]);
    const { context, run } = parserExecution(server.port, { model: server.model }, parserConfig);
    const model = vi.fn(() => ({ text: JSON.stringify({ output: { output: "a", extra: "strip" } }), usage_metadata }));
    context.getInputConnectionData.mockResolvedValue(await realParser(parserConfig, model));
    const [items] = await run();
    expect(items?.map(item => item.json.output)).toStrictEqual([{ output: "a" }, { output: "b" }]);
    expect(items?.map(item => item.json.repairUsage)).toEqual([repairUsage, undefined]);
    expect(items?.map(item => item.pairedItem)).toEqual([{ item: 0 }, { item: 1 }]);
    expect(model).toHaveBeenCalledOnce();
    expect(server.calls()).toBe(2);
  },
);
