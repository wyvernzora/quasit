import { ModelRuntime, createAgentSession, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";

import { compileSchema } from "./compile-schema.js";
import { codes, QuasitError } from "./errors.js";
import { type Model, type RuntimeOptions } from "./contract.js";
import { sessionRequests } from "./requests.js";
import { runTurn } from "./turn.js";
import { createHost } from "./host.js";
import type { Runtime } from "./runtime.js";
import { resources } from "./resources.js";

export function runtimeFor(runtime: ModelRuntime, allowed: readonly string[], options: RuntimeOptions = {}): Runtime {
  const catalog = new Map(runtime.getModels().map(model => [model.provider + "/" + model.id, model]));
  const models: Model[] = allowed.map(id => {
    const model = catalog.get(id);
    if (!model) throw new QuasitError(codes.unavailable, "Unknown configured model: " + id);
    return { id, reasoningEfforts: getSupportedThinkingLevels(model) };
  });

  return createHost(
    {
      models,
      async open(options, limits) {
        const model = catalog.get(options.model);
        const entry = models.find(m => m.id === options.model);
        if (!entry || !model) throw new QuasitError(codes.unavailable, "Model unavailable. Choose a configured model.");
        if (options.reasoningEffort && !entry.reasoningEfforts.includes(options.reasoningEffort))
          throw new QuasitError(
            codes.unavailable,
            "Unsupported reasoning level. Choose from " + entry.reasoningEfforts.join(", "),
          );
        const tools = new Map(
          options.tools.map((tool, i) => [
            tool.name,
            compileSchema(tool.inputSchema, `/tools/${String(i)}/inputSchema`),
          ]),
        );
        if (tools.size !== options.tools.length) throw new QuasitError(codes.invalid, "Duplicate tool name");
        const requests = sessionRequests(runtime);
        const { session } = await createAgentSession({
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
        });
        return {
          prompt: turn => runTurn(session, requests, options, limits, tools, turn),
          dispose: () => {
            session.dispose();
          },
        };
      },
      settle: () => runtime.settleCredentialWrites(),
    },
    options,
  );
}
