import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { onTestFinished } from "vitest";

import { SUBMIT } from "../../src/index.js";

import { answer } from "./classifier.js";

interface SeenRequest {
  readonly path: string | undefined;
  readonly headers: IncomingHttpHeaders;
  readonly body: Record<string, unknown>;
}

const submission = {
  role: "assistant",
  tool_calls: [
    { index: 0, id: "call-1", type: "function", function: { name: SUBMIT, arguments: JSON.stringify(answer) } },
  ],
};

/** The answer that submits what the classifier gives, as OpenAI streams it. */
function submitted() {
  const chunks = [
    { choices: [{ index: 0, delta: submission }] },
    { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
    { choices: [], usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 } },
  ];
  const events = chunks.map(chunk => "data: " + JSON.stringify({ id: "1", object: "chat.completion.chunk", ...chunk }));
  return [...events, "data: [DONE]", ""].join("\n\n");
}

export const submit = (_: SeenRequest, response: ServerResponse) => {
  response.writeHead(200, { "content-type": "text/event-stream" }).end(submitted());
};

/** A provider on this machine, which keeps what it was asked. */
export async function providerServer(respond = submit) {
  const seen: SeenRequest[] = [];
  const server = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on("data", (part: Buffer) => parts.push(part));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(parts).toString()) as SeenRequest["body"];
      const asked = { path: request.url, headers: request.headers, body };
      seen.push(asked);
      respond(asked, response);
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1`;
  return { address, seen, keys: () => seen.map(({ headers }) => headers.authorization) };
}
