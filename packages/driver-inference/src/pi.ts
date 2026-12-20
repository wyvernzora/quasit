import { ModelRuntime, createAgentSession, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";

import { codes, compileForeignSchema, compileSchema, QuasitError } from "@quasit/core";

import { type Model, type InferenceDriverOptions } from "./contract.js";
import { sessionRequests } from "./requests.js";
import { runTurn } from "./turn.js";
import { createHost } from "./host.js";
import { resources } from "./resources.js";

/** Without `allowed`, a task may name any model in Pi's catalog. Credentials are then checked when a run uses it. */
export function runtimeFor(
  runtime: ModelRuntime,
  allowed: readonly string[] | undefined,
  options: InferenceDriverOptions = {},
) {
  const catalog = new Map(runtime.getModels().map(model => [model.provider + "/" + model.id, model]));
  const models: Model[] = (allowed ?? Array.from(catalog.keys())).map(id => {
    const model = catalog.get(id);
    if (!model) throw new QuasitError(codes.unavailable, "Unknown configured model: " + id);
    return { id, reasoningEfforts: getSupportedThinkingLevels(model) };
  });

  return createHost(
    {
      models,
      async open(options, limits, invocation) {
        const model = catalog.get(options.model);
        const entry = models.find(m => m.id === options.model);
        if (!entry || !model)
          throw new QuasitError(
            codes.unavailable,
            allowed
              ? "Model unavailable. Choose a configured model."
              : "Unknown model. Choose a provider/model Pi knows.",
          );
        if (options.reasoningEffort && !entry.reasoningEfforts.includes(options.reasoningEffort))
          throw new QuasitError(
            codes.unavailable,
            "Unsupported reasoning level. Choose from " + entry.reasoningEfforts.join(", "),
          );
        const tools = new Map(
          options.tools.map((tool, i) => [
            tool.name,
            (tool.schemaTier === "foreign" ? compileForeignSchema : compileSchema)(
              tool.inputSchema,
              `/tools/${String(i)}/inputSchema`,
            ),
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
          prompt: turn => runTurn(session, requests, options, limits, tools, { ...turn, invocation }),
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
