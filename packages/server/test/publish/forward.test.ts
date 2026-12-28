import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import type { JsonObject } from "@quasit/core";

import { commit, git } from "../../../../test/git-fixture.js";
import { call } from "../support/api-workspace.js";
import { manifest } from "../support/pull-workspace.js";
import { checked, publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";

// Each publish checks the draft's types in a worker and each run starts one, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

type Server = Awaited<ReturnType<typeof publishServer>>;

const echo = "tasks/echo/task.ts";
const spare = "tasks/spare/task.ts";
const returning = (value: string) => `export default () => ({ value: ${JSON.stringify(value)} });\n`;
/** `checked` with a task `spare` that nothing calls, which a newer commit may change or delete. */
const files = { ...checked, "tasks/spare/task.yaml": manifest(), [spare]: returning("first") };
const added = { "tasks/added/task.yaml": manifest(), "tasks/added/task.ts": returning("added") };

/** Commit `changed` on `main`, removing each path given `null`, and deploy it with a pull. */
async function pulled(p: Server, changed: Record<string, string | null>) {
  for (const [path, text] of Object.entries(changed)) {
    if (text === null) {
      await rm(join(p.root, path));
    }
  }
  const kept = Object.entries(changed).filter((entry): entry is [string, string] => entry[1] !== null);
  const to = kept.length ? await p.advance(Object.fromEntries(kept)) : commit(p.root);
  expect((await call(p.port, "POST", "/pull", "")).json).toMatchObject({ commit: to, changed: true });
  return to;
}

/** The text of `path` in `commit`. */
const text = (p: Server, commit: string, path: string) => git(p.root, "cat-file", "blob", commit + ":" + path);

/** Publish the draft made on the first commit, and assert it went on top of the deployed commit. */
async function forward(p: Server, version: number) {
  const from = p.server.commit;
  const answer = await p.publish(version);
  const to = p.branch();
  expect([answer.status, answer.json]).toEqual([200, { commit: to, previous: from }]);
  expect(git(p.root, "log", "-1", "--format=%P", to)).toBe(from);
  expect(p.server.commit).toBe(to);
  return to;
}

/** Publish the draft, and assert it was refused as stale with `paths`, changing nothing, and logged so. */
async function refusedStale(p: Server, version: number, paths: string[]) {
  const before = await p.snapshot();
  const answer = await p.publish(version);
  expect([answer.status, answer.json]).toEqual([409, { code: "stale", paths }]);
  expect(await p.snapshot()).toEqual(before);
  const files = paths.length === 1 ? "1 of its files differs" : `${String(paths.length)} of its files differ`;
  expect(p.seen("publish refused")).toEqual([
    {
      level: "error",
      msg: "publish refused",
      code: "stale",
      from: before.commit,
      reason: `The draft was made on ${p.head.slice(0, 12)}, and ${files} in the deployed commit`,
    },
  ]);
}

test.each<[string, Record<string, string | null>, JsonObject, string[]]>([
  ["changed by the newer commit", echoing("other"), echoing("draft"), [echo]],
  [
    "deleted by the newer commit while the draft edits it",
    { "tasks/spare/task.yaml": null, [spare]: null },
    { [spare]: returning("draft") },
    [spare],
  ],
  ["added by the newer commit while the draft adds it", added, added, ["tasks/added/task.ts", "tasks/added/task.yaml"]],
  [
    "changed by the newer commit while the draft deletes it",
    { [spare]: returning("other") },
    { [spare]: null },
    [spare],
  ],
  [
    "of several, only those that differ, sorted",
    { [spare]: returning("other"), ...echoing("other") },
    { [spare]: returning("draft"), "tasks/spare/task.yaml": manifest(), "tasks/notify/task.ts": "x", [echo]: "y" },
    [echo, spare],
  ],
])("a draft over a file %s, deployed by a pull, is refused as stale with its path", async (_, newer, draft, paths) => {
  const p = await publishServer(files);
  const version = await p.draft(draft);
  await pulled(p, newer);
  await refusedStale(p, version, paths);
});

test("a draft over files a pull did not change goes on top of the pulled commit", async () => {
  const p = await publishServer(files);
  const version = await p.draft(echoing("draft"));
  const from = await pulled(p, { [spare]: returning("pulled") });
  const to = await forward(p, version);
  expect([text(p, to, spare), text(p, to, echo)]).toEqual([returning("pulled").trim(), echoing("draft")[echo].trim()]);
  expect(git(p.root, "log", "-1", "--format=%P", to)).toBe(from);
  await expect(p.server.engine.invoke("spare", {})).resolves.toMatchObject({ output: { value: "pulled" } });
  await expect(p.server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "draft" } });
});

test("a file changed and changed back by two newer commits does not make a draft stale", async () => {
  const p = await publishServer(files);
  const version = await p.draft({ [spare]: returning("draft") });
  await pulled(p, { [spare]: returning("between") });
  await pulled(p, { [spare]: returning("first") });
  const to = await forward(p, version);
  expect(text(p, to, spare)).toBe(returning("draft").trim());
});

test("a draft on an older commit that fails the check is refused and stays as it was stored", async () => {
  const p = await publishServer(files);
  const version = await p.draft({
    [spare]: "export default () => { const n: number = 'text'; return { n }; };\n",
  });
  await pulled(p, echoing("other"));
  const stored = (await call(p.port, "GET", "/draft")).text;
  const answer = await p.publish(version);
  expect([answer.status, (answer.json as { code: string }).code]).toEqual([422, "rejected"]);
  expect(answer.json).toMatchObject({ check: { ok: false, diagnostics: [{ file: spare }] } });
  expect((await call(p.port, "GET", "/draft")).text).toBe(stored);
  expect(JSON.parse(stored)).toMatchObject({ version, base: p.head });
});

test("a comparison that fails as a git command is rejected with a fixed sentence, git's line in the log only", async () => {
  const p = await publishServer(files);
  const version = await p.draft(echoing("draft"));
  await pulled(p, { [spare]: returning("other") });
  // The commit the draft was made on goes from the object store, so git cannot read its tree.
  await rm(join(p.root, ".git/objects", p.head.slice(0, 2), p.head.slice(2)));
  const before = await p.snapshot();
  const answer = await p.publish(version);
  const sentence = "The draft's commit could not be compared with the deployed commit";
  expect([answer.status, answer.json]).toEqual([422, { code: "rejected", message: sentence }]);
  expect(await p.snapshot()).toEqual(before);
  const [line] = p.seen("publish refused");
  expect(line).toMatchObject({
    code: "rejected",
    reason: expect.stringMatching(/^git diff-tree: /) as string,
  });
  expect(answer.text).not.toContain("diff-tree");
});
