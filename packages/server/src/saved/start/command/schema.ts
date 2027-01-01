import { Ajv2020 } from "ajv/dist/2020.js";

import { closed, distinct, json, tagged, text } from "../../../durable/frames/parts.js";
import { id } from "../../../durable/frames/saved-run/selectors.js";
import { sequence } from "../../activate/command/schema.js";
import { askedTest } from "../../admit/asked-form.js";
import type { RequestedStart } from "../start.js";

/** A request to start one run, by the installation that its sender saw and by nothing else of what is live. */
export interface StartRequest {
  readonly installationId: string;
  /** Decimal text. */
  readonly restoreEpoch: string;
  readonly requestId: string;
  readonly start: RequestedStart;
}

const start = tagged("kind", [
  closed({ kind: { const: "task" }, taskId: id, input: json }),
  closed({ kind: { const: "workflow" }, workflowId: id }),
  closed({ kind: { const: "test" }, snapshotId: id, validationId: id, ...askedTest }),
]);

/** Whether a value has the form of a request. */
export const isStartRequest = new Ajv2020({ discriminator: true, keywords: [distinct] }).compile<StartRequest>(
  closed({ installationId: id, restoreEpoch: sequence, requestId: text, start }),
);
