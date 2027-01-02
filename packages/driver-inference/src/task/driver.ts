import { type Artifact, codes, type Invocation, QuasitError } from "@quasit/core";

import type { Session, SessionOptions, Tool } from "../driver/contract.js";
import type { InferenceInvocation } from "../driver/recorder.js";
import type { Update } from "../driver/result.js";
import type { Backend, InferenceDriver } from "../driver/runtime.js";

function settings({ version, payload }: Artifact, backend: Pick<Backend, "models">): SessionOptions {
  if (version !== 1) {
    throw new QuasitError(codes.unavailable, "Unsupported inference artifact version");
  }
  const { model, instructions, reasoningEffort } = payload;
  if (
    typeof model !== "string" ||
    !model.trim() ||
    typeof instructions !== "string" ||
    !instructions.trim() ||
    Object.keys(payload).some(key => !["model", "instructions", "reasoningEffort"].includes(key))
  ) {
    throw new QuasitError(codes.invalid, "Invalid inference artifact");
  }
  if (reasoningEffort === undefined) {
    return { model, instructions };
  }
  const effort = backend.models
    .find(entry => entry.id === model)
    ?.reasoningEfforts.find(level => level === reasoningEffort);
  if (!effort) {
    throw new QuasitError(codes.unavailable, "Unsupported model or reasoning level");
  }
  return { model, instructions, reasoningEffort: effort };
}

function grantedTools(invocation: Invocation) {
  return invocation.tools.map<Tool>(({ name, description, input, schemaTier, asksPerson }) => ({
    name,
    description,
    inputSchema: input,
    ...(schemaTier && { schemaTier }),
    asksPerson,
    execute: args => {
      const reply = invocation.call(name, args);
      // The session makes one call at a time, so it can do nothing more until this one is answered.
      invocation.drained?.();
      return reply;
    },
  }));
}

function progressForwarder(invocation: Invocation) {
  return (event: Update) => {
    if (event.type === "text") {
      invocation.emit({ type: "progress", text: event.delta });
    }
    if (event.type === "retry") {
      invocation.emit(event);
    }
  };
}

/** Each execution owns one session in the same pool as direct runtime calls. */
export function inferenceTasks(
  backend: Pick<Backend, "models">,
  createSession: (options: SessionOptions, invocation: InferenceInvocation) => Promise<Session>,
): Pick<InferenceDriver, "versions" | "open"> {
  return {
    versions: [1],
    async open(artifact, contract, invocation) {
      const options = settings(artifact, backend);
      const tools = grantedTools(invocation);
      const session = await createSession({ ...options, tools }, invocation);
      return {
        async run(input) {
          const result = await session.prompt({
            prompt: JSON.stringify(input),
            outputSchema: contract.output,
            signal: invocation.signal,
            onUpdate: progressForwarder(invocation),
          });
          if (result.type !== "structured") {
            throw new QuasitError(codes.structured, "Missing submission");
          }
          return result.output;
        },
        dispose: () => session.close(),
      };
    },
  };
}
