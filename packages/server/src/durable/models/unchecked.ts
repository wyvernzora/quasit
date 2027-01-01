import type { Json } from "@quasit/core";

/** Pi's client for Amazon Bedrock opens connections of its own, so its requests could be neither checked nor charged. */
export function asksUnchecked(driver: string, { model }: { readonly model?: Json }) {
  return driver === "inference" && typeof model === "string" && model.startsWith("amazon-bedrock/");
}
