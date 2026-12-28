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

/** Publish `version` of the draft `name` naming `base` in the body. */
const publishOn = (p: Server, name: string, version: number, base: unknown) =>
  call(p.port, "POST", `/drafts/${name}/publish`, JSON.stringify({ version, message: "Change\n", base }));

/** A server whose deployed commit a pull moved past the draft `late`, which a publish would forward. */
async function forwardable() {
  const p = await publishServer(files);
  const version = await p.draft("late", echoing("draft"));
  await p.advance({ [spare]: "export default () => ({ pulled: true });\n" });
  expect((await call(p.port, "POST", "/pull", "")).status).toBe(200);
  return { p, version, deployed: p.branch() };
}

test("a publish that names the deployed commit goes through", async () => {
  const p = await publishServer(files);
  const version = await p.draft("fix", echoing("second"));
  const answer = await publishOn(p, "fix", version, p.head);
  const to = p.branch();
  expect([answer.status, answer.json]).toEqual([200, { commit: to, previous: p.head, draft: "fix" }]);
  expect(git(p.root, "log", "-1", "--format=%P", to)).toBe(p.head);
});

test("a publish that names an older commit is stale, with nothing compared and nothing changed", async () => {
  const { p, version, deployed } = await forwardable();
  const before = await p.snapshot();
  const answer = await publishOn(p, "late", version, p.head);
  expect([answer.status, answer.json]).toEqual([409, { code: "stale" }]);
  expect(await p.snapshot()).toEqual(before);
  expect(before.commit).toBe(deployed);
  expect(p.seen("publish refused")).toEqual([
    {
      level: "error",
      msg: "publish refused",
      code: "stale",
      draft: "late",
      from: deployed,
      reason: `The publish named ${p.head.slice(0, 12)}, not the deployed commit`,
    },
  ]);
  expect(p.seen("published")).toEqual([]);
});

test("a publish that names an older commit is refused before the draft's files are compared", async () => {
  const p = await publishServer(files);
  const version = await p.draft("late", echoing("draft"));
  await p.advance(echoing("pulled"));
  expect((await call(p.port, "POST", "/pull", "")).status).toBe(200);
  // Without base this draft is stale with its path; naming a commit refuses it before that is asked.
  const answer = await publishOn(p, "late", version, p.head);
  expect([answer.status, answer.json]).toEqual([409, { code: "stale" }]);
});

test("the same publish without base is forwarded onto the deployed commit", async () => {
  const { p, version, deployed } = await forwardable();
  const answer = await p.publish("late", version);
  const to = p.branch();
  expect([answer.status, answer.json]).toEqual([200, { commit: to, previous: deployed, draft: "late" }]);
  expect(git(p.root, "log", "-1", "--format=%P", to)).toBe(deployed);
});

test.each<[string, unknown]>([
  ["a short object name", "0123456789ab"],
  ["a number", 1],
  ["a ref name", "main"],
  ["null", null],
  ["an upper-case object name", "A".repeat(40)],
])("a publish that names %s as base is refused as invalid and changes nothing", async (_, base) => {
  const { p, version } = await forwardable();
  const before = await p.snapshot();
  const answer = await publishOn(p, "late", version, base);
  expect([answer.status, answer.json]).toEqual([
    400,
    { code: "invalid", message: "Expected a full object name at /base" },
  ]);
  expect(await p.snapshot()).toEqual(before);
});
