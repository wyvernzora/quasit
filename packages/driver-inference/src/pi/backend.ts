import { ModelRuntime, createAgentSession, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";

import { codes, QuasitError } from "@quasit/core";

import { type Model, type InferenceDriverOptions } from "../driver/contract.js";
import type { Limits } from "../driver/limits.js";
import type { InferenceInvocation } from "../driver/recorder.js";
import type { BoundOptions, Conversation } from "../driver/runtime.js";
import { sessionRequests, type SessionRequests } from "../provider/requests.js";
import { runTurn } from "../turn/run.js";
import { createHost } from "../driver/host.js";

import { resources } from "./resources.js";

type PiModel = ReturnType<ModelRuntime["getModels"]>[number];

interface PiCatalog {
  runtime: ModelRuntime;
  catalog: Map<string, PiModel>;
  models: Model[];
  allowed: readonly string[] | undefined;
}

/** Without `allowed`, a task may name any model in Pi's catalog. Credentials are then checked when a run uses it. */
export function runtimeFor(
  runtime: ModelRuntime,
  allowed: readonly string[] | undefined,
  options: InferenceDriverOptions = {},
) {
  const catalog = new Map(runtime.getModels().map(model => [model.provider + "/" + model.id, model]));
  const models = offeredModels(catalog, allowed);
  const pi: PiCatalog = { runtime, catalog, models, allowed };
  return createHost(
    {
      models,
      open: (request, limits, invocation) => openConversation(pi, request, limits, invocation),
      settle: () => runtime.settleCredentialWrites(),
    },
    options,
  );
}

function offeredModels(catalog: Map<string, PiModel>, allowed: readonly string[] | undefined): Model[] {
  return (allowed ?? Array.from(catalog.keys())).map(id => {
    const model = catalog.get(id);
    if (!model) {
      throw new QuasitError(codes.unavailable, "Unknown configured model: " + id);
    }
    return { id, reasoningEfforts: getSupportedThinkingLevels(model) };
  });
}

async function openConversation(
  pi: PiCatalog,
  options: BoundOptions,
  limits: Limits,
  invocation: InferenceInvocation | undefined,
): Promise<Conversation> {
  const model = requireModel(pi, options);
  const tools = new Map(options.tools.map(tool => [tool.name, tool.validate]));
  const requests = sessionRequests(pi.runtime, invocation?.recorder);
  const { session } = await createAgentSession(agentSessionOptions(model, options, requests));
  return {
    prompt: turn => runTurn({ session, requests, options, limits, validators: tools }, { ...turn, invocation }),
    dispose: () => {
      session.dispose();
    },
  };
}

function requireModel({ catalog, models, allowed }: PiCatalog, options: BoundOptions) {
  const model = catalog.get(options.model);
  const entry = models.find(offered => offered.id === options.model);
  if (!entry || !model) {
    throw new QuasitError(
      codes.unavailable,
      allowed ? "Model unavailable. Choose a configured model." : "Unknown model. Choose a provider/model Pi knows.",
    );
  }
  if (options.reasoningEffort && !entry.reasoningEfforts.includes(options.reasoningEffort)) {
    throw new QuasitError(
      codes.unavailable,
      "Unsupported reasoning level. Choose from " + entry.reasoningEfforts.join(", "),
    );
  }
  return model;
}

function agentSessionOptions(model: PiModel, options: BoundOptions, requests: SessionRequests) {
  return {
    modelRuntime: requests.modelRuntime,
    model,
    noTools: "builtin",
    tools: [],
    ...(options.reasoningEffort && { thinkingLevel: options.reasoningEffort }),
    resourceLoader: resources(options.instructions ?? "Complete the requested task."),
    settingsManager: SettingsManager.inMemory({
      cacheWarming: "off",
      retry: { enabled: true, maxRetries: 2, provider: { maxRetries: 1 } },
    }),
    sessionManager: SessionManager.inMemory(),
  } satisfies Parameters<typeof createAgentSession>[0];
}
