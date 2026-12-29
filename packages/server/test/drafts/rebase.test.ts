import { expect, test, vi } from "vitest";

import { git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

type Server = Awaited<ReturnType<typeof publishServer>>;

const echo = "tasks/echo/task.ts";

/** A server whose draft, made on the first commit over `echo`, is behind a pull of a commit that changes it. */
async function behind() {
  const p = await publishServer();
  const version = await p.draft(echoing("third"));
  await p.advance(echoing("second"));
  expect((await call(p.port, "POST", "/pull", "")).status).toBe(200);
  const answer = await p.publish(version);
  expect([answer.status, answer.json]).toEqual([409, { code: "stale", paths: [echo] }]);
  return { p, version, deployed: p.branch() };
}

const write = (p: Server, body: object) => call(p.port, "PUT", "/draft", JSON.stringify(body));

test("a write with the deployed commit as base resolves a stale draft, which then publishes", async () => {
  const { p, version, deployed } = await behind();
  const answer = await write(p, { version, overlay: echoing("third"), base: deployed });
  const rebased = (answer.json as { version: number }).version;
  expect([answer.status, answer.json]).toEqual([200, { version: rebased, base: deployed }]);
  expect(rebased).toBeGreaterThan(version);
  expect(await p.read()).toEqual({ version: rebased, base: deployed, overlay: echoing("third") });
  const published = await p.publish(rebased);
  const to = p.branch();
  expect([published.status, published.json]).toEqual([200, { commit: to, previous: deployed }]);
  expect(git(p.root, "log", "-1", "--format=%P", to)).toBe(deployed);
  expect(git(p.root, "cat-file", "blob", to + ":" + echo)).toBe(echoing("third")[echo].trim());
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "third" } });
});

test("a write that leaves a draft behind a pull clean answers the base a read then shows, the deployed commit", async () => {
  const { p, version, deployed } = await behind();
  const answer = await write(p, { version, overlay: {} });
  const read = await p.read();
  expect(answer.json).toEqual({ version: read.version, base: deployed });
  expect(read).toEqual({ version: read.version, base: deployed, overlay: {} });
});

test("a write with another commit as base is refused as stale and changes nothing", async () => {
  const { p, version } = await behind();
  const before = await p.read();
  const answer = await write(p, { version, overlay: echoing("fourth"), base: p.head });
  expect([answer.status, answer.json]).toEqual([409, { code: "stale" }]);
  expect(await p.read()).toEqual(before);
  expect(before).toMatchObject({ version, base: p.head, overlay: echoing("third") });
  expect(p.seen("draft refused")).toEqual([
    { level: "error", msg: "draft refused", code: "stale", reason: "The base is not the deployed commit" },
  ]);
});

const pattern = 'body/base must match pattern "^(?:[0-9a-f]{40}|[0-9a-f]{64})$"';

test.each<[string, unknown, string]>([
  ["a short object name", "0123456789ab", pattern],
  ["a number", 1, "body/base must be string"],
  ["a ref name", "main", pattern],
  ["null", null, "body/base must be string"],
  ["an upper-case object name", "A".repeat(40), pattern],
])("a write with %s as base is refused as invalid and changes nothing", async (_, base, message) => {
  const { p, version } = await behind();
  const before = await p.read();
  const answer = await write(p, { version, overlay: echoing("fourth"), base });
  expect([answer.status, answer.json]).toEqual([400, { code: "invalid", message }]);
  expect(await p.read()).toEqual(before);
});

test("a write without base keeps the draft's own base", async () => {
  const { p, version } = await behind();
  const answer = await write(p, { version, overlay: echoing("fourth") });
  expect([answer.status, answer.json]).toMatchObject([200, { base: p.head }]);
  expect(await p.read()).toMatchObject({ base: p.head, overlay: echoing("fourth") });
});

test("a write with the deployed commit as base and a wrong version is a conflict that keeps the base", async () => {
  const { p, version, deployed } = await behind();
  const before = await p.read();
  const answer = await write(p, { version: version + 1000, overlay: echoing("fourth"), base: deployed });
  expect([answer.status, answer.json]).toEqual([409, { code: "conflict" }]);
  expect(await p.read()).toEqual(before);
});
