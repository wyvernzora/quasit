import { createRequire } from "node:module";

import type { IDataObject, IExecuteFunctions, INode, INodeParameters } from "n8n-workflow";
import { expect, onTestFinished, vi } from "vitest";

import { listen, type WorkerOptions } from "@quasit/worker";

import { Quasit } from "../src/index.js";

import { data, editor } from "./fixture.js";

export const { Workflow, NodeOperationError } = createRequire(import.meta.url)(
  "n8n-workflow",
) as typeof import("n8n-workflow");

type Runtime = WorkerOptions["runtime"];
type Conversation = Awaited<ReturnType<Runtime["open"]>>;

/** Exercise the real connection, worker and session lifecycle with a scripted model. */
export async function endpoint(prompt: Conversation["prompt"], timeoutMs = 1800000) {
  const dispose = vi.fn<Conversation["dispose"]>();
  const open = vi.fn<Runtime["open"]>(() => Promise.resolve({ prompt, dispose }));
  const server = await listen({
    token: data.token,
    maxSessions: 1,
    limits: { timeoutMs },
    runtime: {
      models: [{ id: "example/text", reasoningEfforts: ["off", "high"] }],
      open,
      settle: () => Promise.resolve(),
    },
  });
  onTestFinished(async () => {
    await server.close();
    expect(dispose).toHaveBeenCalledTimes(open.mock.calls.length);
  });
  return { port: server.port, stats: server.stats, open, dispose };
}

export function execution(port: number, items: IDataObject[], settings: INodeParameters = {}) {
  const fields = editor({ ...data, port });
  const quasit = new Quasit();
  const input = items.map(json => ({ json }));
  const node: INode = {
    ...fields.getNode(),
    id: "node",
    name: "Quasit",
    type: "quasit",
    typeVersion: 1,
    position: [0, 0],
    parameters: { worker: "general", model: "example/text", prompt: "=Write {{ $json.name }}", ...settings },
  };
  const workflow = new Workflow({
    nodes: [node],
    connections: {},
    active: false,
    nodeTypes: { getByName: () => quasit, getByNameAndVersion: () => quasit, getKnownTypes: () => ({}) },
  });
  const controller = new AbortController();
  const context = {
    getNode: () => node,
    getParentNodes: vi.fn<IExecuteFunctions["getParentNodes"]>(() => []),
    getInputConnectionData: vi.fn<IExecuteFunctions["getInputConnectionData"]>(),
    getCredentials: vi.fn((name: string) => fields.getCredentials(name)),
    getInputData: () => input,
    getExecutionCancelSignal: (): AbortSignal | undefined => controller.signal,
    continueOnFail: () => false,
    getNodeParameter: vi.fn((name: string, index: number, fallback?: unknown): unknown => {
      const value = node.parameters[name];
      if (value === undefined) return fallback;
      return workflow.expression.getParameterValue(value, null, 0, index, node.name, input, "manual", {});
    }),
  };
  return { context, controller, run: () => quasit.execute.call(context) };
}
