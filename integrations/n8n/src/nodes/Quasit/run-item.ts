import { credentials, type CredentialContext } from "../../credentials/read.js";
import { connectedTools } from "../../tools/callbacks.js";
import type { CallbackContext } from "../../tools/bindings.js";
import { openClient } from "../../discovery.js";

import { ItemError, itemError } from "./item-error.js";
import { itemOutput } from "./item-output.js";
import type { OutputFormat } from "./output-format.js";
import type { itemInput } from "./item-input.js";
import { withUsage } from "./item-usage.js";

/** Isolate transport failures as well as session history. Never replay a failed item. */
export async function runItem(
  context: CredentialContext & CallbackContext,
  input: ReturnType<typeof itemInput>,
  signal?: AbortSignal,
  format?: OutputFormat,
) {
  const { worker, model, effort, prompt, timeoutMs } = input;
  const fields = await credentials(context);
  signal?.throwIfAborted();
  const client = await openClient(fields, signal);
  let invoked = false;
  try {
    const { limits } = await client.describeWorker(worker);
    if (timeoutMs > limits.timeoutMs)
      throw new ItemError(`Timeout exceeds the worker limit of ${String(limits.timeoutMs / 1000)} seconds.`);
    const selected = (await client.listModels(worker)).find(entry => entry.id === model);
    if (!selected) throw new ItemError("Model unavailable. Select a model again.");
    const reasoningEffort = selected.reasoningEfforts.find(level => level === effort);
    if (effort && !reasoningEffort) throw new ItemError("Reasoning effort unavailable. Select a level again.");

    const tools = await connectedTools(context, input.index, signal, () => {
      invoked = true;
    });
    const deadline = performance.now() + timeoutMs;
    const result = await client.run({
      tools,
      worker,
      model,
      prompt,
      timeoutMs,
      ...(format && { outputSchema: format.outputSchema }),
      ...(reasoningEffort && { reasoningEffort }),
      ...(signal && { signal }),
    });
    const { output, ...metadata } = await itemOutput(result, deadline, format, signal);
    return { ...withUsage(output, result.usage), ...metadata };
  } catch (error) {
    throw itemError(error, invoked);
  } finally {
    client.close();
  }
}
