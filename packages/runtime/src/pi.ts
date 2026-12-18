import { runTurn } from './turn.js';
import { compile } from './schema.js';
import type { Runtime } from './index.js';
import {
  createExtensionRuntime,
  type ResourceLoader,
  ModelRuntime,
  createAgentSession,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { codes, QuasitError, type Model } from '@quasit/protocol';

function resources(prompt: string): ResourceLoader {
  const runtime = createExtensionRuntime();
  return {
    getExtensions: () => ({ extensions: [], errors: [], runtime }),
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => prompt,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => undefined,
    reload: () => Promise.resolve(),
  };
}

export function runtimeFor(runtime: ModelRuntime, allowed: readonly string[]): Runtime {
  const catalog = new Map(
    runtime.getModels().map((model) => [model.provider + '/' + model.id, model]),
  );
  const models: Model[] = allowed.map((id) => {
    const model = catalog.get(id);
    if (!model) throw new QuasitError(codes.unavailable, 'Unknown configured model: ' + id);
    return { id, reasoningEfforts: getSupportedThinkingLevels(model) };
  });

  return {
    models,
    async open(options, limits) {
      const model = catalog.get(options.model);
      const entry = models.find((m) => m.id === options.model);
      if (
        !entry ||
        !model ||
        (options.reasoningEffort && !entry.reasoningEfforts.includes(options.reasoningEffort))
      )
        throw new QuasitError(codes.unavailable, 'Unavailable model or reasoning level');
      const tools = new Map(options.tools.map((tool) => [tool.name, compile(tool.inputSchema)]));
      if (tools.size !== options.tools.length)
        throw new QuasitError(codes.invalid, 'Duplicate client tool name');
      const { session } = await createAgentSession({
        modelRuntime: runtime,
        model,
        noTools: 'builtin',
        tools: [],
        ...(options.reasoningEffort && { thinkingLevel: options.reasoningEffort }),
        resourceLoader: resources(options.instructions ?? 'Complete the requested task.'),
        settingsManager: SettingsManager.inMemory({
          cacheWarming: 'off',
          retry: { enabled: true, maxRetries: 2, provider: { maxRetries: 1 } },
        }),
        sessionManager: SessionManager.inMemory(),
      });
      return {
        prompt: (turn) => runTurn(session, options, limits, tools, turn),
        dispose: () => {
          session.dispose();
        },
      };
    },
    settle: () => runtime.settleCredentialWrites(),
  };
}
