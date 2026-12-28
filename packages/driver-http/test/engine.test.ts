import { expect, it, vi } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { httpConnection } from "@quasit/driver-http";
import {
  createEngine,
  inMemoryCatalog,
  inMemoryRunStore,
  type TaskRevision,
  type TaskDriver,
  type ToolPolicy,
} from "@quasit/core";

import { secretsOf } from "../../connections/test/secrets.js";

import { secret, serve } from "./support/server.js";

const schema = { type: "object" };
const call = { method: "POST", path: "/tickets", query: { notify: "yes" }, body: { title: "Late parcel" } };

const task: TaskRevision = {
  revision: "v1",
  manifest: {
    name: "support/open-ticket",
    description: "Open a ticket",
    driver: "fake",
    input: schema,
    output: schema,
    tools: [{ alias: "tickets", target: "tickets-api/request" }],
  },
  artifact: { version: 1, payload: {} },
};

it("runs a task that calls the request tool and keeps the secret out of the history", async () => {
  const { received, origin } = await serve((_, response) => {
    response.writeHead(201, { "content-type": "application/json" }).end('{"id":7}');
  });
  const config = {
    "tickets-api": {
      driver: "http",
      baseUrl: origin,
      auth: { header: "Authorization", secret: "token" },
    },
  };
  const connections = connectionsOf(config, secretsOf({ token: secret }), { http: httpConnection });
  const open = vi.fn<TaskDriver["open"]>((_, __, invocation) =>
    Promise.resolve({ run: () => invocation.call("tickets", call), dispose: () => Promise.resolve() }),
  );
  const store = inMemoryRunStore();
  const policy = vi.fn<ToolPolicy>(() => true);
  const engine = createEngine({
    tasks: inMemoryCatalog([task]),
    drivers: { fake: { versions: [1], open, close: () => Promise.resolve() } },
    sources: connections.sources,
    policy,
    history: { store, capture: () => true },
  });
  try {
    const { runId, output } = await engine.invoke("support/open-ticket", {});
    const trace = await store.read(runId);
    expect(JSON.stringify(trace)).not.toContain("s3cr3t");
    expect(received).toMatchObject([{ url: "/tickets?notify=yes", headers: { authorization: secret } }]);
    expect(policy.mock.calls[0]?.[2]).toMatchObject({ kind: "host", contract: { name: "tickets-api/request" } });
    const tool = trace?.events.find(event => event.type === "started" && event.name === "tickets-api/request");
    expect(tool).toMatchObject({ input: { value: call } });
    const id = tool?.type === "started" ? tool.invocationId : undefined;
    const finished = trace?.events.find(event => event.type === "finished" && event.invocationId === id);
    expect(finished).toMatchObject({ status: "succeeded", output: { value: { status: 201, json: { id: 7 } } } });
    expect(output).toEqual({ status: 201, json: { id: 7 } });
    // The strict tier is the default, so a contract bound under it carries no tier.
    expect(open.mock.calls[0]?.[2].tools).toEqual([expect.objectContaining({ name: "tickets" })]);
    expect(open.mock.calls[0]?.[2].tools[0]).not.toHaveProperty("schemaTier");
  } finally {
    await engine.close();
    await connections.close();
  }
});
