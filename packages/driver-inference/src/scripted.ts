import { isDeepStrictEqual } from "node:util";

import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, InMemoryCredentialStore } from "@earendil-works/pi-ai";

import { codes, type JsonObject, QuasitError } from "@quasit/core";

import type { InferenceDriverOptions } from "./driver/contract.js";
import { runtimeFor } from "./pi/backend.js";
import type { InferenceDriver } from "./driver/runtime.js";

interface Step {
  name: string;
  arguments: JsonObject;
}

function validArguments(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  return isDeepStrictEqual(value, JSON.parse(JSON.stringify(value)));
}

function snapshot(steps: readonly Step[]): readonly Step[] {
  try {
    if (!Array.isArray(steps) || !steps.length) {
      throw new TypeError();
    }
    const script: readonly Step[] = structuredClone(steps);
    for (const { name, arguments: args } of script) {
      if (typeof name !== "string" || !name.trim() || !validArguments(args)) {
        throw new TypeError();
      }
    }
    return script;
  } catch {
    throw new QuasitError(codes.invalid, "Expected a nonempty script of tool names and JSON object arguments");
  }
}

/**
 * Run Pi offline with model faux/faux-1. Each session starts at the first tool call.
 * Use short scripts that fit the context window. Compaction can drop earlier steps.
 * Include submit_response in the script to exercise structured output validation.
 */
export async function createScriptedDriver(
  steps: readonly Step[],
  options?: InferenceDriverOptions,
): Promise<InferenceDriver> {
  const script = snapshot(steps);
  const pi = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  const faux = fauxProvider({ models: [{ id: "faux-1" }] });
  pi.registerNativeProvider({
    ...faux.provider,
    streamSimple(model, context, options) {
      // The provider shares a queue. Only the requesting transcript determines the next step.
      faux.appendResponses([
        ({ messages }) => {
          const step = script[messages.filter(message => message.role === "assistant").length];
          if (!step) {
            throw new Error("Script exhausted");
          }
          return fauxAssistantMessage(fauxToolCall(step.name, step.arguments));
        },
      ]);
      // Pi's simulated prompt cache otherwise retains each closed session's transcript.
      return faux.provider.streamSimple(model, context, { ...options, cacheRetention: "none" });
    },
  });
  return runtimeFor(pi, ["faux/faux-1"], options);
}
