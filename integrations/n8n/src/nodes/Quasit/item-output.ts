import type { Result } from "@quasit/client";

import { parseEnvelope } from "./parser-envelope.js";
import { ItemError } from "./item-error.js";
import type { OutputFormat } from "./output-format.js";

export async function itemOutput(result: Result, format?: OutputFormat) {
  if (!format) {
    if (result.type !== "text" || !result.text.trim()) throw new ItemError("Quasit returned no text answer.");
    return { output: result.text };
  }
  if (result.type !== "structured" || !format.validate(result.output))
    throw new ItemError("Quasit returned no valid structured submission.");
  if (!format.parser) return { output: result.output };

  const parsed = await parseEnvelope(format.parser, JSON.stringify({ output: result.output })).catch(() => {
    throw new ItemError("The Structured Output Parser rejected the submission.");
  });
  if (!parsed || typeof parsed !== "object" || !("output" in parsed) || !format.validate(parsed.output))
    throw new ItemError("The parser result does not satisfy the output schema.");
  return { output: parsed.output };
}
