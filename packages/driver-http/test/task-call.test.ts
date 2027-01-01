import { setImmediate } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import { connectionsOf } from "@quasit/connections";
import { httpConnection } from "@quasit/driver-http";
import {
  evaluateRun,
  type Execution,
  inMemoryCatalog,
  type TaskRevision,
  type TaskDriver,
  type ToolPolicy,
} from "@quasit/core";

import { secretsOf } from "../../connections/test/secrets.js";
import { memoryJournal, outline } from "../../core/test/support/journal.js";
import { callOf, positionsWith } from "../../core/test/support/recording/observations.js";

import { type Received, secret, serve } from "./support/server.js";

/** What nothing recorded may hold. It is named here, since a failure prints the lines about its assertion. */
const secretPart = "s3cr3t";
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

/** Its task sends the ticket and answers what it got for it. */
function ticketDriver(dispose: Execution["dispose"]) {
  const open = vi.fn<TaskDriver["open"]>((_, __, invocation) => {
    const run = () => {
      const reply = invocation.call("tickets", call);
      invocation.drained?.();
      return reply;
    };
    return Promise.resolve({ run, dispose });
  });
  return { versions: [1], open, close: () => Promise.resolve() };
}

/** Evaluate the task against a local server until `settled`. `released` is the end of the cleanup that this helper starts then. */
async function openTicket({ isGranted = true, dispose = () => Promise.resolve() } = {}) {
  const { received, origin } = await serve((_, response) => {
    response.writeHead(201, { "content-type": "application/json" }).end('{"id":7}');
  });
  const auth = { header: "Authorization", secret: "token" };
  const config = { "tickets-api": { driver: "http", baseUrl: origin, auth } };
  const connections = connectionsOf(config, secretsOf({ token: secret }), { http: httpConnection });
  const fake = ticketDriver(dispose);
  const policy = vi.fn<ToolPolicy>(() => isGranted);
  const host = { tasks: inMemoryCatalog([task]), drivers: { fake }, sources: connections.sources, policy };
  const { records, ...journal } = memoryJournal();
  const { result, settled } = evaluateRun(host, { task: "support/open-ticket", input: {} }, journal);
  const released = settled.then(() => fake.close()).then(() => connections.close());
  // It runs before the server closes, since that was registered first.
  onTestFinished(() => released);
  return { received, records, open: fake.open, policy, result, settled, released };
}

/** What was received, without the headers: a failed assertion would print the credential. */
const requestsOf = (received: readonly Received[]) => received.map(({ method, url }) => ({ method, url }));

it("runs a task that calls the request tool", async () => {
  const { received, records, open, policy, result } = await openTicket();
  const returned = await result;
  // Before any assertion that would print them.
  expect(JSON.stringify(returned).includes(secretPart)).toBe(false);
  expect(positionsWith(records, secretPart)).toEqual([]);
  expect(returned).toEqual({ status: 201, json: { id: 7 } });
  expect(requestsOf(received)).toEqual([{ method: "POST", url: "/tickets?notify=yes" }]);
  expect(policy.mock.calls[0]?.[2]).toMatchObject({ kind: "host", contract: { name: "tickets-api/request" } });
  expect(outline(records)).toEqual([
    "0 open 0",
    "1 enter 0",
    "2 open 0/0",
    "3 result 0/0 succeeded",
    "4 close 0 succeeded",
  ]);
  const { issue, answer } = callOf(records, "tickets-api/request");
  expect(issue).toMatchObject({ position: 2, step: { subject: { alias: "tickets" } } });
  expect(issue?.body).toHaveProperty("input", call);
  const output = { status: 201, json: { id: 7 } };
  expect(answer).toMatchObject({ position: 3, body: { status: "succeeded", output } });
  // The strict tier is the default, so a contract bound under it carries no tier.
  expect(open.mock.calls[0]?.[2].tools).toEqual([expect.objectContaining({ name: "tickets" })]);
  expect(open.mock.calls[0]?.[2].tools[0]).not.toHaveProperty("schemaTier");
});

it("sends the secret to the server and keeps it out of what is recorded", async () => {
  const { received, records, result } = await openTicket();
  await result;
  expect(received.map(({ headers }) => headers.authorization === secret)).toEqual([true]);
  expect(records).toHaveLength(5);
  expect(positionsWith(records, secretPart)).toEqual([]);
});

it("sends nothing for a task whose tool the policy refuses", async () => {
  const { received, records, open, policy, result, released } = await openTicket({ isGranted: false });
  await expect(result).rejects.toMatchObject({ code: "tool", message: "Task failed: support/open-ticket" });
  await released;
  expect(policy).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
  expect(requestsOf(received)).toEqual([]);
  expect(outline(records)).toEqual(["0 open 0", "1 close 0 failed"]);
  const { issue, answer } = callOf(records, "support/open-ticket");
  expect(issue).toMatchObject({ position: 0, body: { revision: "v1", input: {} } });
  expect(answer).toMatchObject({ position: 1, body: { error: "tool" } });
});

it("settles only once the driver has disposed of a task that returned", async () => {
  const disposing = Promise.withResolvers<undefined>();
  const held = Promise.withResolvers<undefined>();
  const dispose = () => {
    disposing.resolve(undefined);
    return held.promise;
  };
  const { result, settled } = await openTicket({ dispose });
  onTestFinished(() => {
    held.resolve(undefined);
  });
  const ended: string[] = [];
  void result.then(
    () => ended.push("result"),
    () => ended.push("failure"),
  );
  void settled.then(() => ended.push("settled"));
  await disposing.promise;
  await setImmediate();
  expect(ended).not.toContain("settled");
  held.resolve(undefined);
  await settled;
  await setImmediate();
  expect(ended).toEqual(["result", "settled"]);
});
