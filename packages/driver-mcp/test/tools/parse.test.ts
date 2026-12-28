import { expect, it } from "vitest";

import { connectMcp } from "../mcp-server.js";
import { serveRaw } from "../support/raw-mcp.js";

const signal = () => AbortSignal.timeout(5000);

// Raw JSON, so `__proto__` is an own key on the wire as a server could send it.
const schema = '{"type":"object","properties":{"__proto__":{"type":"string"},"name":{"type":"string"}}}';
const result =
  '{"content":[{"type":"text","text":"ok","extension":"keep"}],"structuredContent":{"__proto__":1,"ok":true}}';

it("returns what the SDK parsed, which drops own __proto__ keys and undefined content block fields", async () => {
  const server = await serveRaw([], (message, response) => {
    if (message.method !== "tools/list" && message.method !== "tools/call") {
      return false;
    }
    const body = message.method === "tools/list" ? `{"tools":[{"name":"echo","inputSchema":${schema}}]}` : result;
    response.writeHead(200, { "content-type": "application/json", "mcp-session-id": "raw" });
    response.end(`{"jsonrpc":"2.0","id":${String(message.id)},"result":${body}}`);
    return true;
  });
  const [echo] = await connectMcp(server.url).list(signal());
  expect(Object.keys(echo?.contract.input.properties as object)).toEqual(["name"]);
  const output = await echo?.execute({}, signal());
  expect(JSON.stringify(output)).toBe('{"content":[{"type":"text","text":"ok"}],"structuredContent":{"ok":true}}');
});
