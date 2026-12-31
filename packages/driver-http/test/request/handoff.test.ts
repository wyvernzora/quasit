import { expect, it } from "vitest";

import type { HandedRequest } from "@quasit/connections";
import { httpConnectionWith } from "@quasit/driver-http";

import { connectHttp, serve } from "../support/server.js";

it("hands each request to its host and sends none that the host refuses", async () => {
  const { received, origin } = await serve();
  const handed: [HandedRequest, number][] = [];
  const http = httpConnectionWith(request => {
    handed.push([request, received.length]);
    if (request.method === "DELETE") {
      throw new Error("the host's own reason");
    }
  });
  const { tool, close } = await connectHttp(origin, http);
  const call = (method: string) => tool.execute({ method, path: "/tickets" }, AbortSignal.timeout(5000));
  await expect(call("GET")).resolves.toEqual({ status: 200, text: "" });
  const refusal = await call("DELETE").catch((error: unknown) => error);
  await expect(call("POST")).resolves.toEqual({ status: 200, text: "" });
  await close();
  // Nothing the host threw is told to the task.
  expect(refusal).toStrictEqual(new Error("Request failed for tickets-api/request"));
  expect(handed).toEqual([
    [{ connection: "tickets-api", method: "GET" }, 0],
    [{ connection: "tickets-api", method: "DELETE" }, 1],
    [{ connection: "tickets-api", method: "POST" }, 1],
  ]);
  expect(received.map(request => request.method)).toEqual(["GET", "POST"]);
});
