import { createRequire } from "node:module";

import type { IExecuteFunctions, INodeExecutionData } from "n8n-workflow";

import type { CredentialContext } from "../../credentials/read.js";

import { itemInput, type Parameters } from "./item-input.js";
import { awaitParser } from "./parser-cancellation.js";
import { outputFormat } from "./output-format.js";
import { runItem } from "./run-item.js";

// Use the host's CommonJS entry point so n8n recognizes its own error class.
const { NodeOperationError } = createRequire(import.meta.url)("n8n-workflow") as typeof import("n8n-workflow");

type ExecutionContext = Pick<CredentialContext, "getCredentials"> &
  Parameters &
  Pick<
    IExecuteFunctions,
    | "getParentNodes"
    | "getInputConnectionData"
    | "getInputData"
    | "getExecutionCancelSignal"
    | "getNode"
    | "continueOnFail"
  >;

/** Cancellation ends the entire batch, even when individual failures can continue. */
export async function execute(this: ExecutionContext): Promise<INodeExecutionData[][]> {
  const output: INodeExecutionData[] = [];
  const signal = this.getExecutionCancelSignal();
  for (const [index, item] of this.getInputData().entries()) {
    const pairedItem = { item: index };
    try {
      signal?.throwIfAborted();
      const input = itemInput(this, item, index);
      const format = await awaitParser(signal, () => outputFormat(this, index));
      signal?.throwIfAborted();
      const json = await runItem(this, input, signal, format);
      signal?.throwIfAborted();
      output.push({ json, pairedItem });
    } catch (error) {
      // n8n recognizes an interrupted NodeOperationError by the literal "canceled" in its message.
      if (signal?.aborted)
        throw new NodeOperationError(this.getNode(), "Quasit execution canceled.", { itemIndex: index });
      const message = error instanceof Error ? error.message : "Quasit job failed.";
      if (!this.continueOnFail()) throw new NodeOperationError(this.getNode(), message, { itemIndex: index });
      output.push({ json: { error: message }, pairedItem });
    }
  }
  return [output];
}
