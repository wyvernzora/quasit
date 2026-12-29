import { expect, test, vi } from "vitest";

import { git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { manifest } from "../support/pull-workspace.js";
import { checked, publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

type Server = Awaited<ReturnType<typeof publishServer>>;

const spare = "tasks/spare/task.ts";
/** `checked` with a task `spare` that nothing calls, which a newer commit changes. */
const files = { ...checked, "tasks/spare/task.yaml": manifest(), [spare]: "export default () => ({});\n" };

/** Publish `version` of the draft naming `base` in the body. */
const publishOn = (p: Server, version: number, base: unknown) =>
  call(p.port, "POST", "/draft/publish", JSON.stringify({ version, message: "Change\n", base }));

/** A server whose deployed commit a pull moved past the draft, which a publish would forward. */
async function forwardable() {
  const p = await publishServer(files);
  const version = await p.draft(echoing("draft"));
  await p.advance({ [spare]: "export default () => ({ pulled: true });\n" });
  expect((await call(p.port, "POST", "/pull", "")).status).toBe(200);
  return { p, version, deployed: p.branch() };
}

test("a publish that names the deployed commit goes through", async () => {
  const p = await publishServer(files);
  const version = await p.draft(echoing("second"));
  const answer = await publishOn(p, version, p.head);
  const to = p.branch();
  expect([answer.status, answer.json]).toEqual([200, { commit: to, previous: p.head }]);
  expect(git(p.root, "log", "-1", "--format=%P", to)).toBe(p.head);
});

test("a publish that names an older commit is stale, with nothing compared and nothing changed", async () => {
  const { p, version, deployed } = await forwardable();
  const before = await p.snapshot();
  const answer = await publishOn(p, version, p.head);
  expect([answer.status, answer.json]).toEqual([409, { code: "stale" }]);
  expect(await p.snapshot()).toEqual(before);
  expect(before.commit).toBe(deployed);
  expect(p.seen("publish refused")).toEqual([
    {
      level: "error",
      msg: "publish refused",
      code: "stale",
      from: deployed,
      reason: `The publish named ${p.head.slice(0, 12)}, not the deployed commit`,
    },
  ]);
  expect(p.seen("published")).toEqual([]);
});

test("a publish that names an older commit is refused before the draft's files are compared", async () => {
  const p = await publishServer(files);
  const version = await p.draft(echoing("draft"));
  await p.advance(echoing("pulled"));
  expect((await call(p.port, "POST", "/pull", "")).status).toBe(200);
  // Without base this draft is stale with its path; naming a commit refuses it before that is asked.
  const answer = await publishOn(p, version, p.head);
  expect([answer.status, answer.json]).toEqual([409, { code: "stale" }]);
});

test("the same publish without base is forwarded onto the deployed commit", async () => {
  const { p, version, deployed } = await forwardable();
  const answer = await p.publish(version);
  const to = p.branch();
  expect([answer.status, answer.json]).toEqual([200, { commit: to, previous: deployed }]);
  expect(git(p.root, "log", "-1", "--format=%P", to)).toBe(deployed);
});

const pattern = 'body/base must match pattern "^(?:[0-9a-f]{40}|[0-9a-f]{64})$"';

test.each<[string, unknown, string]>([
  ["a short object name", "0123456789ab", pattern],
  ["a number", 1, "body/base must be string"],
  ["a ref name", "main", pattern],
  ["null", null, "body/base must be string"],
  ["an upper-case object name", "A".repeat(40), pattern],
])("a publish that names %s as base is refused as invalid and changes nothing", async (_, base, message) => {
  const { p, version } = await forwardable();
  const before = await p.snapshot();
  const answer = await publishOn(p, version, base);
  expect([answer.status, answer.json]).toEqual([400, { code: "invalid", message }]);
  expect(await p.snapshot()).toEqual(before);
});
