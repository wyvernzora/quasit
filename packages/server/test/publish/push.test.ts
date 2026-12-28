import { expect, test, vi } from "vitest";

import { git } from "../../../../test/git-fixture.js";
import { publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";

// Each push checks the pushed files' types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const typeError = {
  "tasks/echo/task.ts": 'export default (input: object) => { const n: number = "text"; return { ...input, n }; };\n',
};

test("a push over a draft that holds files is refused as draft_dirty and changes neither the draft nor the commit", async () => {
  const p = await publishServer();
  await p.draft(echoing("console"));
  const before = await p.snapshot();
  expect(await p.push(echoing("checkout"))).toMatchObject({ status: 409, json: { code: "draft_dirty" } });
  expect(await p.snapshot()).toEqual(before);
  expect(p.seen("publish refused").map(({ code }) => code)).toEqual(["draft_dirty"]);
});

test("a push the check refuses leaves the draft clean, and the next push goes through", async () => {
  const p = await publishServer();
  const before = await p.snapshot();
  expect(await p.push(typeError)).toMatchObject({ status: 422, json: { code: "rejected" } });
  expect(await p.snapshot()).toEqual(before);
  expect((await p.push(echoing("second"))).status).toBe(200);
});

test("a push leaves the draft clean on its commit, with published naming the commit and the version it ran over", async () => {
  const p = await publishServer();
  const { version } = await p.read();
  const pushed = await p.push(echoing("second"), "Say second\n");
  const commit = p.branch();
  expect(pushed).toMatchObject({ status: 200, json: { commit, previous: p.head } });
  expect(await p.read()).toEqual({
    version: version + 1,
    base: commit,
    overlay: {},
    published: { commit, version },
  });
  expect(git(p.root, "show", `${commit}:tasks/echo/task.ts`)).toContain('from: "second"');
  expect(p.seen("published").map(entry => entry.version)).toEqual([version]);
});

test("a push that names another commit than the deployed one is refused as stale, and one onto a branch that moved as behind", async () => {
  const p = await publishServer();
  const before = await p.snapshot();
  const elsewhere = "0".repeat(40);
  expect(await p.push(echoing("second"), "m", elsewhere)).toMatchObject({ status: 409, json: { code: "stale" } });
  expect(await p.snapshot()).toEqual(before);
  await p.advance(echoing("other"));
  expect(await p.push(echoing("second"))).toMatchObject({ status: 409, json: { code: "behind" } });
  // Refused before a commit is written, so the log line names none.
  expect(p.seen("publish refused").map(({ code, to }) => [code, to])).toEqual([
    ["stale", undefined],
    ["behind", undefined],
  ]);
  expect(await p.read()).toEqual(before.draft);
  expect(p.server.commit).toBe(p.head);
});
