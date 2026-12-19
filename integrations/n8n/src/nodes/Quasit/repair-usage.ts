function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Report only counters on this external LangChain message, never add them to worker usage. */
export function repairUsage(message: object) {
  const usage = "usage_metadata" in message ? message.usage_metadata : undefined;
  if (!usage || typeof usage !== "object") return { complete: false };
  const input = "input_tokens" in usage && usage.input_tokens;
  const output = "output_tokens" in usage && usage.output_tokens;
  const total = "total_tokens" in usage && usage.total_tokens;
  return {
    complete: count(input) && count(output) && count(total),
    ...(count(input) && { inputTokens: input }),
    ...(count(output) && { outputTokens: output }),
    ...(count(total) && { totalTokens: total }),
  };
}
