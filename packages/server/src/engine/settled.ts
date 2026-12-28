import type { OverlayCatalog } from "@quasit/catalog";
import { createEngine, type EngineOptions, type HostTool, type RunStore } from "@quasit/core";

import type { ServerSettings } from "../settings/sections/server.js";

import { toolPolicy } from "./tools/policy.js";

interface EngineParts {
  readonly tasks: OverlayCatalog;
  readonly drivers: EngineOptions["drivers"];
  readonly tools: readonly HostTool[];
}

/** The engine whose every run takes its limits and conversation capture from the settings as it starts. */
export function settledEngine({ tasks, drivers, tools }: EngineParts, settings: () => ServerSettings, store: RunStore) {
  return createEngine({
    tasks,
    drivers,
    tools,
    policy: toolPolicy,
    limits: () => settings().limits,
    history: {
      store,
      captureConversation: () => settings().captureConversation,
      canRead: () => true,
      capture: () => true,
    },
  });
}
