import { expect, it } from "vitest";

import { ToolError } from "@quasit/core";

import { requestTool, serve } from "../support/server.js";

const cap = 1048576;

it("fails a response over the cap without waiting for the rest of the body", async () => {
  let written = 0;
  const { origin } = await serve((_, response) => {
    const chunk = Buffer.alloc(65536, "a");
    const pump = () => {
      let more = true;
      while (more && written <= 64 * cap) {
        written += chunk.length;
        more = response.write(chunk);
      }
    };
    response.on("drain", pump);
    pump();
  });
  const tool = await requestTool(origin);
  await expect(tool.execute({ method: "GET", path: "/" }, AbortSignal.timeout(5000))).rejects.toThrow(
    new ToolError("Response body exceeded 1048576 bytes for tickets-api/request. Request less data."),
  );
  expect(written).toBeLessThan(16 * cap);
});

it("accepts a response of exactly the cap", async () => {
  const { origin } = await serve((_, response) => response.end(Buffer.alloc(cap, "a")));
  const tool = await requestTool(origin);
  const result = await tool.execute({ method: "GET", path: "/" }, AbortSignal.timeout(5000));
  expect(result.text).toHaveLength(cap);
});

it.each([
  ["before the response headers", false],
  ["after the response starts", true],
])("aborts an in-flight request %s and the server sees the disconnect", async (_, headers) => {
  const started = Promise.withResolvers<boolean>();
  const closed = Promise.withResolvers<boolean>();
  const { origin } = await serve((_, response) => {
    response.on("close", () => {
      closed.resolve(true);
    });
    if (headers) {
      response.writeHead(200).write("partial");
    }
    started.resolve(true);
  });
  const tool = await requestTool(origin);
  const controller = new AbortController();
  const running = tool.execute({ method: "GET", path: "/" }, controller.signal);
  await started.promise;
  controller.abort();
  await expect(running).rejects.toThrow(/(Request|Response) failed for tickets-api\/request/);
  await expect(running).rejects.not.toBeInstanceOf(ToolError);
  await closed.promise;
});
