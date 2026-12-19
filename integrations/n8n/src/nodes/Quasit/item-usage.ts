import type { Json, TokenUsage } from "@quasit/client";

/** Attach only this prompt's final SDK summary. Retries are already included. */
export function withUsage<T extends Json>(output: T, usage?: TokenUsage) {
  if (!usage) return { output };

  const { input, cacheRead, cacheWrite } = usage;
  const inputTokens =
    input !== undefined && cacheRead !== undefined && cacheWrite !== undefined
      ? input + cacheRead + cacheWrite
      : undefined;
  return {
    output,
    usage: {
      ...usage,
      ...(Number.isSafeInteger(inputTokens) && { inputTokens }),
      ...(usage.output !== undefined && { outputTokens: usage.output }),
    },
  };
}
