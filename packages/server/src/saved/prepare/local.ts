import { type JsonObject, type TaskFormat, TaskRefusal } from "@quasit/core";

import type { TaskText } from "../commands/request.js";

import type { TaskContract } from "./contract.js";
import { type Diagnostic, diagnosticOf } from "./diagnostic.js";
import { encodeProduct, maxProductBytes, type ProductBytes } from "./product.js";

/** What one version of a task says for itself. Its name and what it calls are not among it. */
export interface LocalFields extends Pick<TaskText, "driver" | "source"> {
  /** Already checked, as is that the settings are JSON. */
  readonly contract: TaskContract;
  /** The driver's own settings. */
  readonly options: JsonObject;
  /** The executable format, and with it the loader that can open it. */
  readonly abi: string;
}

/** An executable product, or what the author has to correct before there is one. */
export type Preparation =
  ({ readonly state: "prepared" } & ProductBytes) | { readonly state: "refused"; readonly diagnostic: Diagnostic };

/**
 * What `format` makes of the fields. A mistake of the author is answered as a diagnostic, the same each time. Whatever
 * else goes wrong is thrown as it is, since it says nothing of the version and must not be kept as its result.
 */
export function prepareLocal(fields: LocalFields, format: TaskFormat, maxBytes = maxProductBytes): Preparation {
  const { source, ...executed } = fields;
  try {
    const artifact = format.prepare(fields.options)(source);
    return { state: "prepared", ...encodeProduct({ ...executed, artifact }, maxBytes) };
  } catch (error) {
    if (!(error instanceof TaskRefusal)) {
      throw error;
    }
    return { state: "refused", diagnostic: diagnosticOf(error) };
  }
}
