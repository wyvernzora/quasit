import { join } from "node:path";

import { createJiti } from "jiti";
import type { INodeParameters, NodeTypeAndVersion } from "n8n-workflow";
import { vi } from "vitest";

import type { JsonObject } from "@quasit/client";

import { execution } from "./execution-fixture.js";

export function parserNode(schema: JsonObject): NodeTypeAndVersion {
  return {
    name: "Structured Output Parser",
    type: "@n8n/n8n-nodes-langchain.outputParserStructured",
    typeVersion: 1.3,
    disabled: false,
    parameters: { schemaType: "manual", inputSchema: JSON.stringify(schema) },
  };
}

export function parserExecution(port: number, settings: INodeParameters = {}, ...nodes: NodeTypeAndVersion[]) {
  const job = execution(port, [{}, {}], { prompt: "Submit the result", outputMode: "parser", ...settings });
  job.context.getParentNodes.mockImplementation((_, options) =>
    options?.connectionType === "ai_outputParser" ? nodes : [],
  );
  return job;
}

// Opt in to the host's own supplyData and parse implementations without shipping LangChain.
export const langchain = process.env.N8N_LANGCHAIN_DIR;
export async function realParser(node: NodeTypeAndVersion, model?: unknown) {
  if (!langchain) throw new Error("Set N8N_LANGCHAIN_DIR to n8n's packages/@n8n/nodes-langchain");
  const load = createJiti(import.meta.url, { alias: { "@utils": join(langchain, "utils") }, fsCache: false });
  const { OutputParserStructured } = await load.import<{
    OutputParserStructured: new () => {
      supplyData(index: number): Promise<{ response: { parse(text: string): Promise<unknown> } }>;
    };
  }>(join(langchain, "nodes/output_parser/OutputParserStructured/OutputParserStructured.node.ts"));
  const context = {
    getNode: () => node,
    getNodeParameter: (key: string, _: number, fallback: unknown) => node.parameters?.[key] ?? fallback,
    addInputData: () => ({ index: 0 }),
    addOutputData: vi.fn(),
    logAiEvent: vi.fn(),
    getInputConnectionData: () => Promise.resolve(model),
  };
  const { response } = await new OutputParserStructured().supplyData.call(context, 0);
  return response;
}
