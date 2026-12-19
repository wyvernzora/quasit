import { expect, test } from "vitest";

import type { JsonObject } from "@quasit/client";

import { endpoint } from "./execution-fixture.js";
import { langchain, parserExecution, parserNode, realParser } from "./parser-fixture.js";

const cases: { name: string; schema: JsonObject; output: JsonObject; expected: JsonObject }[] = [
  {
    name: "both envelope shapes match",
    schema: { type: "object", properties: { output: { type: "object" } } },
    output: { output: { ok: true } },
    expected: { output: { ok: true } },
  },
  {
    name: "required string",
    schema: { type: "object", properties: { output: { type: "string" } }, required: ["output"] },
    output: { output: "yes" },
    expected: { output: "yes" },
  },
  {
    name: "only the output field survives parsing",
    schema: { type: "object", properties: { output: { type: "string" } } },
    output: { output: "yes", extra: true },
    expected: { output: "yes" },
  },
  {
    name: "nested user output fields",
    schema: { type: "object", properties: { output: { type: "object" } } },
    output: { output: { output: "yes" } },
    expected: { output: { output: "yes" } },
  },
];

for (const host of ["double", "n8n"]) {
  test.skipIf(host === "n8n" && !langchain).each(cases)(
    host + " preserves the domain output field when $name",
    async ({ schema, output, expected }) => {
      const server = await endpoint(() => Promise.resolve({ type: "structured", output }));
      const node = parserNode(schema);
      const { context, run } = parserExecution(server.port, {}, node);
      const parser =
        host === "n8n"
          ? await realParser(node)
          : {
              schema: { parseAsync: () => Promise.resolve({ output: expected }) },
              async parse() {
                const envelope = await this.schema.parseAsync();
                return envelope.output;
              },
            };
      context.getInputConnectionData.mockResolvedValue(parser);
      await expect(run()).resolves.toStrictEqual([
        [0, 1].map(item => ({ json: { output: expected }, pairedItem: { item } })),
      ]);
    },
  );
}
