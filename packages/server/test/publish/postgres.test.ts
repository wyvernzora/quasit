import { expect, it, vi } from "vitest";

import { openServer } from "@quasit/server";

import { git } from "../../../../test/git-fixture.js";
import { asAdmin, withPostgres } from "../../../store-postgres/test/database.js";
import { call } from "../support/api-workspace.js";
import { echoing, repository } from "../support/ref-workspace.js";
import { fakeInference } from "../support/server-workspace.js";

// Start-up opens the database and reads a commit, and a publish checks types in a worker, which can take seconds.
vi.setConfig({ testTimeout: 60_000 });

withPostgres("a publish on a Postgres database", (url, database) => {
  it("is the commit a restart on the same database runs, wherever the branch is then, with the draft as it was", async () => {
    const { root, head } = await repository(echoing("first"));
    const open = () =>
      openServer({
        workspace: root,
        ref: "main",
        publish: true,
        env: { DATABASE_URL: url() },
        apiPort: 0,
        inference: () => Promise.resolve(fakeInference().driver),
      });
    const first = await open();
    let published: string;
    let draft: unknown;
    try {
      const port = first.apiPort ?? 0;
      const write = (version: number, overlay: object) =>
        call(port, "PUT", "/draft", JSON.stringify({ version, overlay }));
      const { version } = (await write(0, echoing("second"))).json as { version: number };
      const answer = await call(port, "POST", "/draft/publish", JSON.stringify({ version, message: "Second" }));
      expect(answer.status).toBe(200);
      published = (answer.json as { commit: string }).commit;
      const clean = (await call(port, "GET", "/draft")).json as { version: number };
      expect((await write(clean.version, echoing("third"))).status).toBe(200);
      draft = (await call(port, "GET", "/draft")).json;
      expect(draft).toMatchObject({
        base: published,
        overlay: echoing("third"),
        published: { commit: published, version },
      });
    } finally {
      await first.close({ graceMs: 0 });
    }
    // Moved back behind the server's back, so only the stored deployed commit can name the published one.
    git(root, "update-ref", "refs/heads/main", head);
    const second = await open();
    try {
      expect(second.commit).toBe(published);
      await expect(second.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "second" } });
      const port = second.apiPort ?? 0;
      expect((await call(port, "GET", "/draft")).json).toEqual(draft);
      const reverted = (await call(port, "DELETE", "/draft")).json as { version: number };
      expect(reverted.version).toBeGreaterThan((draft as { version: number }).version);
    } finally {
      await second.close({ graceMs: 0 });
    }
    const rows = await asAdmin(
      "SELECT namespace, key FROM quasit_kv WHERE namespace LIKE 'quasit/draft%' ORDER BY 1",
      database,
    );
    expect(rows.rows).toEqual([
      { namespace: "quasit/draft", key: "draft" },
      { namespace: "quasit/draft-versions", key: "last" },
    ]);
  });
});
