import { expect, it, vi } from "vitest";

import { openServer } from "@quasit/server";

import { git } from "../../../../test/git-fixture.js";
import { withPostgres } from "../../../store-postgres/test/database.js";
import { call } from "../support/api-workspace.js";
import { echoing, repository } from "../support/ref-workspace.js";
import { fakeInference } from "../support/server-workspace.js";

// Start-up opens the database and reads a commit, and a publish checks types in a worker, which can take seconds.
vi.setConfig({ testTimeout: 60_000 });

withPostgres("a publish on a Postgres database", url => {
  it("is the commit a restart on the same database runs, wherever the branch is then", async () => {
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
    try {
      const port = first.apiPort ?? 0;
      const overlay = echoing("second");
      const stored = await call(port, "PUT", "/drafts/fix", JSON.stringify({ version: 0, overlay }));
      const { version } = stored.json as { version: number };
      const answer = await call(port, "POST", "/drafts/fix/publish", JSON.stringify({ version, message: "Second" }));
      expect(answer.status).toBe(200);
      published = (answer.json as { commit: string }).commit;
    } finally {
      await first.close({ graceMs: 0 });
    }
    // Moved back behind the server's back, so only the stored deployed commit can name the published one.
    git(root, "update-ref", "refs/heads/main", head);
    const second = await open();
    try {
      expect(second.commit).toBe(published);
      await expect(second.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "second" } });
    } finally {
      await second.close({ graceMs: 0 });
    }
  });
});
