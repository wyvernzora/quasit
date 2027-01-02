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

import { keyedProviders } from "./keyed-providers.js";
import { resources } from "./resources.js";

type PiModel = ReturnType<ModelRuntime["getModels"]>[number];

interface PiCatalog {
  runtime: ModelRuntime;
  allowed: readonly string[] | undefined;
}

/** Without `allowed`, a task may name any model that Pi has by then. Credentials are checked when a run uses it. */
export function runtimeFor(
  runtime: ModelRuntime,
  allowed: readonly string[] | undefined,
  options: InferenceDriverOptions = {},
) {
  const pi: PiCatalog = { runtime, allowed };
  checkModels(pi);
  const host = createHost(
    {
      get models() {
        return offeredModels(pi);
      },
      open: (request, limits, invocation) => openConversation(pi, request, limits, invocation),
      settle: () => runtime.settleCredentialWrites(),
    },
    options,
  );
  // A spread would copy the models of this moment.
  return Object.assign(host, { setProviders: keyedProviders(runtime) });
}

function checkModels({ runtime, allowed = [] }: PiCatalog) {
  const unknown = allowed.find(id => !findModel(runtime, id));
  if (unknown !== undefined) {
    throw new QuasitError(codes.unavailable, "Unknown configured model: " + unknown);
  }
}

const modelId = ({ provider, id }: PiModel) => provider + "/" + id;

const findModel = (runtime: ModelRuntime, id: string) => runtime.getModels().find(model => modelId(model) === id);

const offeredModels = ({ runtime, allowed }: PiCatalog): Model[] =>
  runtime
    .getModels()
    .filter(model => allowed?.includes(modelId(model)) ?? true)
    .map(model => ({ id: modelId(model), reasoningEfforts: getSupportedThinkingLevels(model) }));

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

function requireModel({ runtime, allowed }: PiCatalog, options: BoundOptions) {
  const isAllowed = allowed?.includes(options.model) ?? true;
  const model = isAllowed ? findModel(runtime, options.model) : undefined;
  if (!model) {
    throw new QuasitError(
      codes.unavailable,
      allowed ? "Model unavailable. Choose a configured model." : "Unknown model. Choose a provider/model Pi knows.",
    );
  }
  const reasoningEfforts = getSupportedThinkingLevels(model);
  if (options.reasoningEffort && !reasoningEfforts.includes(options.reasoningEffort)) {
    throw new QuasitError(codes.unavailable, "Unsupported reasoning level. Choose from " + reasoningEfforts.join(", "));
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
