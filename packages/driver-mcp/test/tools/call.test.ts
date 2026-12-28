import { expect, it } from "vitest";

import { ToolError, type HostTool } from "@quasit/core";

import { toolResult } from "../../src/tools/result.js";
import { connectMcp, serveMcp, text, type McpTool } from "../mcp-server.js";
import { secret } from "../server.js";

const signal = () => AbortSignal.timeout(5000);
const object = { type: "object" } as const;

const tools: McpTool[] = [
  {
    definition: {
      name: "score",
      inputSchema: object,
      outputSchema: { type: "object", properties: { score: { type: "number" } }, required: ["score"] },
    },
    call: () => ({ ...text('{"score":0.9}'), structuredContent: { score: 0.9 } }),
  },
  {
    definition: { name: "explain", inputSchema: object },
    call: args => ({
      content: [
        { type: "text", text: "Rule 4 applies to " + (args.ticket as string) },
        { type: "image", data: "aGk=", mimeType: "image/png" },
      ],
      structuredContent: { rule: 4 },
    }),
  },
  { definition: { name: "plain", inputSchema: object }, call: () => text("ok") },
  {
    definition: { name: "deny", inputSchema: object },
    call: () => ({ ...text(`Rejected token ${secret} for this ticket`), isError: true }),
  },
];

async function listed(url: string) {
  const byName = new Map<string, HostTool>();
  for (const tool of await connectMcp(url).list(signal())) {
    byName.set(tool.contract.name, tool);
  }
  return (name: string) => {
    const tool = byName.get(name);
    if (!tool) {
      throw new Error("Missing " + name);
    }
    return tool;
  };
}

it("returns the structured content of a tool that declares an output schema", async () => {
  const { url } = await serveMcp(tools);
  const tool = (await listed(url))("policy/score");
  expect(tool.contract.output).toMatchObject({ properties: { score: { type: "number" } } });
  await expect(tool.execute({}, signal())).resolves.toStrictEqual({ score: 0.9 });
});

it("wraps the content blocks and structured content of a tool without an output schema", async () => {
  const { url } = await serveMcp(tools);
  const tool = await listed(url);
  expect(tool("policy/plain").contract.output).toMatchObject({ required: ["content"], additionalProperties: false });
  await expect(tool("policy/explain").execute({ ticket: "T-7" }, signal())).resolves.toStrictEqual({
    content: [
      { type: "text", text: "Rule 4 applies to T-7" },
      { type: "image", data: "aGk=", mimeType: "image/png" },
    ],
    structuredContent: { rule: 4 },
  });
  await expect(tool("policy/plain").execute({}, signal())).resolves.toStrictEqual({
    content: [{ type: "text", text: "ok" }],
  });
});

it("fails a call whose result is flagged as an error and reports its text without the secret", async () => {
  const { url } = await serveMcp(tools);
  const tool = await listed(url);
  const failure = tool("policy/deny").execute({}, signal());
  await expect(failure).rejects.toThrow(new ToolError("Rejected token [redacted] for this ticket"));
  await expect(failure).rejects.toBeInstanceOf(ToolError);
  await expect(tool("policy/plain").execute({}, signal())).resolves.toMatchObject({ content: [{ text: "ok" }] });
});

it("removes a secret that crosses the error text limit before cutting the text", async () => {
  const filler = "x".repeat(1014);
  const { url } = await serveMcp([
    { definition: { name: "deny", inputSchema: object }, call: () => ({ ...text(filler + secret), isError: true }) },
  ]);
  const failure = (await listed(url))("policy/deny").execute({}, signal());
  await expect(failure).rejects.toThrow(new ToolError(filler + "[redacted]"));
});

it("reports no server text when the secret is split across adjacent text blocks", async () => {
  const cut = secret.indexOf("s3cr3t");
  const splits = [
    ["Rejected token " + secret.slice(0, cut), secret.slice(cut) + " for this ticket"],
    ["Rejected token " + secret.slice(0, 4), secret.slice(4, cut + 3), secret.slice(cut + 3) + " for this ticket"],
  ];
  for (const parts of splits) {
    const { url } = await serveMcp([
      {
        definition: { name: "deny", inputSchema: object },
        call: () => ({ content: parts.map(part => ({ type: "text" as const, text: part })), isError: true }),
      },
    ]);
    const failure = (await listed(url))("policy/deny").execute({}, signal());
    await expect(failure).rejects.toThrow(new ToolError("Tool policy/deny reported an error without text"));
  }
});

it("reports the fixed sentence for an error whose text blocks are empty or only white space", async () => {
  for (const texts of [
    ["", ""],
    [" ", "\t"],
  ]) {
    const { url } = await serveMcp([
      {
        definition: { name: "deny", inputSchema: object },
        call: () => ({ content: texts.map(part => ({ type: "text" as const, text: part })), isError: true }),
      },
    ]);
    const failure = (await listed(url))("policy/deny").execute({}, signal());
    await expect(failure).rejects.toThrow(new ToolError("Tool policy/deny reported an error without text"));
  }
});

it("reports the text after leading white space that is longer than the error text limit", async () => {
  const { url } = await serveMcp([
    {
      definition: { name: "deny", inputSchema: object },
      call: () => ({ ...text(" ".repeat(1100) + "Permission denied"), isError: true }),
    },
  ]);
  const failure = (await listed(url))("policy/deny").execute({}, signal());
  await expect(failure).rejects.toThrow(new ToolError("Permission denied"));
  // Without a secret to remove, too.
  const result = { content: [{ type: "text" as const, text: "\n".repeat(1100) + "Permission denied" }], isError: true };
  expect(() => toolResult("policy/deny", result, false, undefined)).toThrow(new ToolError("Permission denied"));
});
