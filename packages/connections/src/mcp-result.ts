import type { CallToolResult } from "@modelcontextprotocol/client";

import type { JsonObject } from "@quasit/core";

const content = {
  type: "array",
  items: { type: "object" },
  description: "The server's content blocks in order, such as text, image, audio and resource blocks.",
};

/** Published as the output of a tool that declares no output schema. */
export const wrappedOutput = {
  type: "object",
  properties: {
    content,
    structuredContent: { description: "The server's structured result, present only when it sent one." },
  },
  required: ["content"],
  additionalProperties: false,
};

const maxErrorText = 1024;

/** Text blocks of an error result, joined, with the credential removed if the server echoed it, then capped. */
function errorText(result: CallToolResult, secret: string | undefined) {
  const text = result.content.flatMap(block => (block.type === "text" ? [block.text] : [])).join("\n");
  return (secret ? text.replaceAll(secret, "[redacted]") : text).slice(0, maxErrorText);
}

/**
 * A result flagged as an error fails the call. A tool with an output schema returns its structured
 * content. Any other result returns its content blocks verbatim, and its structured content if any.
 */
export function toolResult(name: string, result: CallToolResult, declared: boolean, secret: string | undefined) {
  if (result.isError) {
    const text = errorText(result, secret);
    throw new Error(`Tool ${name} reported an error` + (text ? ": " + text : ""));
  }
  const { content, structuredContent } = result;
  if (declared) {
    if (typeof structuredContent !== "object" || structuredContent === null || Array.isArray(structuredContent))
      throw new Error(`Tool ${name} returned no structured content`);
    return structuredContent as JsonObject;
  }
  const wrapped = { content, ...(structuredContent !== undefined && { structuredContent }) };
  return wrapped as unknown as JsonObject;
}
