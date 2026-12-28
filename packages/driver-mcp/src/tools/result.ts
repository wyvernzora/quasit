import type { CallToolResult } from "@modelcontextprotocol/client";

import { ToolError, type JsonObject } from "@quasit/core";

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

/**
 * Text blocks of an error result, joined, with the credential removed if the server echoed it, then capped. A
 * credential split across adjacent blocks would survive the removal, so then none of the server's text is reported.
 * Text that is only white space is no text, and leading white space is cut before the cap, so the cap keeps text.
 */
function errorText(result: CallToolResult, secret: string | undefined) {
  const blocks = result.content.flatMap(block => (block.type === "text" ? [block.text] : []));
  const text = blocks.join("\n");
  if (!text.trim()) {
    return "";
  }
  if (!secret) {
    return text.trimStart().slice(0, maxErrorText);
  }
  const redacted = text.replaceAll(secret, "[redacted]");
  if (blocks.join("").includes(secret) && redacted.replaceAll("\n", "").includes(secret)) {
    return "";
  }
  return redacted.trimStart().slice(0, maxErrorText);
}

/**
 * A result flagged as an error fails the call with the server's text, which the caller may read. A tool with an
 * output schema returns its structured content. Any other result returns its content blocks verbatim, and its
 * structured content if any.
 */
export function toolResult(name: string, result: CallToolResult, declared: boolean, secret: string | undefined) {
  if (result.isError) {
    throw new ToolError(errorText(result, secret) || `Tool ${name} reported an error without text`);
  }
  const { content, structuredContent } = result;
  if (declared) {
    if (typeof structuredContent !== "object" || structuredContent === null || Array.isArray(structuredContent)) {
      throw new Error(`Tool ${name} returned no structured content`);
    }
    return structuredContent as JsonObject;
  }
  const wrapped = { content, ...(structuredContent !== undefined && { structuredContent }) };
  return wrapped as unknown as JsonObject;
}
