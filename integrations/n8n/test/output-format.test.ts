import { expect, test, vi } from "vitest";

import { Quasit } from "../src/index.js";

import { endpoint } from "./execution-fixture.js";
import { parserExecution, parserNode } from "./parser-fixture.js";

const schema = { type: "object", properties: { count: { type: "integer" } }, required: ["count"] };
const node = parserNode(schema);

test("offers one parser input and static format and schema fields", () => {
  const { inputs, properties } = new Quasit().description;
  expect(inputs).toContainEqual(expect.objectContaining({ type: "ai_outputParser", maxConnections: 1 }));
  expect(properties.find(field => field.name === "outputMode")).toMatchObject({
    default: "text",
    noDataExpression: true,
    options: [{ value: "text" }, { value: "schema" }, { value: "parser" }],
  });
  expect(properties.find(field => field.name === "outputSchema")).toMatchObject({
    noDataExpression: true,
    required: true,
    displayOptions: { show: { outputMode: ["schema"] } },
  });
});

test.each([
  [{}, [], "exactly one"],
  [{}, [node, node], "exactly one"],
  [{}, [{ ...node, disabled: true }], "exactly one"],
  [{}, [{ ...node, type: "unrelated" }], "v1.3"],
  [{}, [{ ...node, typeVersion: 1.2 }], "v1.3"],
  [{}, [{ ...node, parameters: { schemaType: "fromJson" } }], "Define using JSON Schema"],
  [{}, [{ ...node, parameters: { ...node.parameters, autoFix: "={{ $json.fix }}" } }], "Auto-Fix"],
  [{ outputMode: "text" }, [node], "Disconnect"],
  [{ outputMode: "schema", outputSchema: JSON.stringify(schema) }, [node], "Disconnect"],
  [{ outputMode: "unknown" }, [], "valid output format"],
  [{ outputMode: "schema" }, [], "static JSON Schema"],
  [{ outputMode: "schema", outputSchema: "={{ $json.schema }}" }, [], "static JSON Schema"],
  [{ outputMode: "schema", outputSchema: "{" }, [], "valid JSON"],
  [{ outputMode: "schema", outputSchema: "[]" }, [], "JSON object"],
  [{}, [{ ...node, parameters: { schemaType: "manual", inputSchema: "={{ $json.schema }}" } }], "static JSON Schema"],
] as const)(
  "rejects missing or incompatible configuration before connecting %#",
  async (settings, parents, message) => {
    const { run, context } = parserExecution(0, settings, ...parents);
    await expect(run()).rejects.toThrow(message);
    expect(context.getInputConnectionData).not.toHaveBeenCalled();
    expect(context.getCredentials).not.toHaveBeenCalled();
  },
);

test.each([
  [{ type: "array" }, "/outputSchema/type"],
  [{ type: "object", properties: { "a/b": { type: "string", pattern: "[" } } }, "/properties/a~1b/pattern"],
  [{ type: "object", properties: { id: { type: "string", format: "uuid" } } }, "/properties/id/format"],
  [{ type: "object", properties: { id: { type: "string", minLength: -1 } } }, "/properties/id/minLength"],
  [{ type: "object", properties: { id: { $ref: "#/id" } } }, "/properties/id/$ref"],
] as const)("identifies unsupported constraints for either schema source %#", async (bad, path) => {
  const jobs = [
    parserExecution(0, { outputMode: "schema", outputSchema: JSON.stringify(bad) }),
    parserExecution(0, {}, parserNode(bad)),
  ];
  for (const { run, context } of jobs) {
    await expect(run()).rejects.toThrow(path);
    expect(context.getInputConnectionData).not.toHaveBeenCalled();
    expect(context.getCredentials).not.toHaveBeenCalled();
  }
});

test("requires a supplied parser and never exposes initialization errors", async () => {
  const { run, context } = parserExecution(0, {}, node);
  context.getInputConnectionData.mockRejectedValueOnce(new Error("sensitive")).mockResolvedValueOnce({});
  context.continueOnFail = () => true;
  const [items] = await run();
  expect(items?.map(item => item.json.error)).toEqual(
    [0, 1].map(() => "Could not initialize the connected Structured Output Parser v1.3."),
  );
  expect(context.getCredentials).not.toHaveBeenCalled();
});

test("sends every original constraint and rejects invalid worker output before parsing", async () => {
  const server = await endpoint(({ outputSchema }) => {
    expect(outputSchema).toStrictEqual(schema);
    return Promise.resolve({ type: "structured", output: { count: "2" } });
  });
  const { context, run } = parserExecution(server.port, {}, node);
  const parse = vi.fn();
  context.getInputConnectionData.mockResolvedValue({ parse });
  await expect(run()).rejects.toThrow("no valid structured submission");
  expect(parse).not.toHaveBeenCalled();
  expect(context.getParentNodes).toHaveBeenCalledWith("Quasit", {
    depth: 1,
    connectionType: "ai_outputParser",
    includeNodeParameters: true,
  });
});

test.each(["schema", "parser"])("accepts a static %s schema object from a saved workflow", async outputMode => {
  const server = await endpoint(({ outputSchema }) => {
    expect(outputSchema).toStrictEqual(schema);
    return Promise.resolve({ type: "structured", output: { count: 2 } });
  });
  const { run, context } =
    outputMode === "parser"
      ? parserExecution(server.port, {}, { ...node, parameters: { schemaType: "manual", inputSchema: schema } })
      : parserExecution(server.port, { outputMode, outputSchema: schema });
  context.getInputConnectionData.mockResolvedValue({
    parse: (text: string) => Promise.resolve(JSON.parse(text) as unknown),
  });
  const [items] = await run();
  expect(items?.map(item => item.json.output)).toEqual([{ count: 2 }, { count: 2 }]);
});

test.each(["schema", "parser"])("rejects nested expressions in saved %s objects before discovery", async outputMode => {
  const dynamic = { type: "object", properties: { id: { type: "string", enum: ["={{ $json.id }}"] } } };
  const { run, context } =
    outputMode === "parser"
      ? parserExecution(0, {}, { ...node, parameters: { schemaType: "manual", inputSchema: dynamic } })
      : parserExecution(0, { outputMode, outputSchema: dynamic });
  await expect(run()).rejects.toThrow("static JSON Schema");
  expect(context.getInputConnectionData).not.toHaveBeenCalled();
  expect(context.getCredentials).not.toHaveBeenCalled();
});

test("preserves literal equals-prefixed strings inside static JSON text", async () => {
  const literal = { type: "object", properties: { id: { type: "string", enum: ["=literal"] } } };
  const server = await endpoint(({ outputSchema }) => {
    expect(outputSchema).toStrictEqual(literal);
    return Promise.resolve({ type: "structured", output: { id: "=literal" } });
  });
  const { run } = parserExecution(server.port, { outputMode: "schema", outputSchema: JSON.stringify(literal) });
  const [items] = await run();
  expect(items?.map(item => item.json.output)).toEqual([{ id: "=literal" }, { id: "=literal" }]);
});
