import { expect, test, vi } from "vitest";

import { git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

type Server = Awaited<ReturnType<typeof publishServer>>;

const echo = "tasks/echo/task.ts";

/** A server where `stale`, made on the first commit over `echo`, is behind a publish of another draft over it. */
async function behind() {
  const p = await publishServer();
  const one = await p.draft("one", echoing("second"));
  const version = await p.draft("stale", echoing("third"));
  expect((await p.publish("one", one)).status).toBe(200);
  const answer = await p.publish("stale", version);
  expect([answer.status, answer.json]).toEqual([409, { code: "stale", paths: [echo] }]);
  return { p, version, deployed: p.branch() };
}

const write = (p: Server, name: string, body: object) => call(p.port, "PUT", "/drafts/" + name, JSON.stringify(body));
const stored = async (p: Server, name: string) => (await call(p.port, "GET", "/drafts/" + name)).json;

/** When a draft was created and last written, which these assertions do not pin. */
const times = { createdAt: expect.any(Number) as number, updatedAt: expect.any(Number) as number };

test("a write with the deployed commit as base resolves a stale draft, which then publishes", async () => {
  const { p, version, deployed } = await behind();
  const answer = await write(p, "stale", { version, overlay: echoing("third"), base: deployed });
  const rebased = (answer.json as { version: number }).version;
  expect([answer.status, answer.json]).toEqual([200, { name: "stale", version: rebased, base: deployed, ...times }]);
  expect(rebased).toBeGreaterThan(version);
  expect(await stored(p, "stale")).toEqual({
    name: "stale",
    version: rebased,
    base: deployed,
    ...times,
    overlay: echoing("third"),
  });
  const published = await p.publish("stale", rebased);
  const to = p.branch();
  expect([published.status, published.json]).toEqual([200, { commit: to, previous: deployed, draft: "stale" }]);
  expect(git(p.root, "log", "-1", "--format=%P", to)).toBe(deployed);
  expect(git(p.root, "cat-file", "blob", to + ":" + echo)).toBe(echoing("third")[echo].trim());
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "third" } });
});

test("a new draft written with the deployed commit as base is made on it", async () => {
  const p = await publishServer();
  const answer = await write(p, "new", { version: 0, overlay: {}, base: p.head });
  expect([answer.status, answer.json]).toMatchObject([200, { name: "new", base: p.head }]);
});

test("a write with another commit as base is refused as stale and changes nothing", async () => {
  const { p, version } = await behind();
  const before = await stored(p, "stale");
  const answer = await write(p, "stale", { version, overlay: echoing("fourth"), base: p.head });
  expect([answer.status, answer.json]).toEqual([409, { code: "stale" }]);
  expect(await stored(p, "stale")).toEqual(before);
  expect(before).toMatchObject({ version, base: p.head, overlay: echoing("third") });
  expect(p.seen("draft refused")).toEqual([
    { level: "error", msg: "draft refused", code: "stale", reason: "The base is not the deployed commit" },
  ]);
});

test.each<[string, unknown]>([
  ["a short object name", "0123456789ab"],
  ["a number", 1],
  ["a ref name", "main"],
  ["null", null],
  ["an upper-case object name", "A".repeat(40)],
])("a write with %s as base is refused as invalid and changes nothing", async (_, base) => {
  const { p, version } = await behind();
  const before = await stored(p, "stale");
  const answer = await write(p, "stale", { version, overlay: echoing("fourth"), base });
  expect([answer.status, answer.json]).toEqual([
    400,
    { code: "invalid", message: "Expected a full object name at /base" },
  ]);
  expect(await stored(p, "stale")).toEqual(before);
});

test("a write without base keeps the draft's own base", async () => {
  const { p, version } = await behind();
  const answer = await write(p, "stale", { version, overlay: echoing("fourth") });
  expect([answer.status, answer.json]).toMatchObject([200, { name: "stale", base: p.head }]);
  expect(await stored(p, "stale")).toMatchObject({ base: p.head, overlay: echoing("fourth") });
});

test("a write with the deployed commit as base and a wrong version is a conflict that keeps the base", async () => {
  const { p, version, deployed } = await behind();
  const before = await stored(p, "stale");
  const answer = await write(p, "stale", { version: version + 1000, overlay: echoing("fourth"), base: deployed });
  expect([answer.status, answer.json]).toEqual([409, { code: "conflict" }]);
  expect(await stored(p, "stale")).toEqual(before);
});
