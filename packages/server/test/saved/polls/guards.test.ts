import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import { modelServer, tokens } from "../../support/durable/model-server.js";
import { token } from "../../support/saved/operations.js";
import { type Does, polledInstallation, type PolledInstallation } from "../../support/saved/polling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const spend = `SELECT execution_kind AS kind, execution_id AS id, path, used_tokens::int AS used FROM quasit_model_spend`;

interface Replacing {
  readonly what: string;
  readonly does: Does;
  readonly replaces?: (installation: PolledInstallation) => Promise<unknown>;
  /** When it is replaced, if not as the first letter is sent. */
  readonly at?: readonly ["onList", number];
  /** How many letters are sent, if not one. */
  readonly sent?: number;
}

const renewing: Replacing["replaces"] = ({ operate }) => operate([{ ...token, value: "second value" }]);

const replacings: readonly Replacing[] = [
  { what: "its next request once the automation was changed", does: { sends: 2 } },
  { what: "its next change once the automation was changed", does: { sends: 1, keeps: true } },
  {
    what: "a request on a connection that was replaced under it",
    does: { sends: 2 },
    replaces: renewing,
    // The first session lists the tools for the source, and each of the next ones is of a call.
    at: ["onList", 3],
  },
  {
    what: "the tools of a connection that was replaced as it listed them",
    does: { sends: 1 },
    replaces: renewing,
    at: ["onList", 1],
    sent: 0,
  },
];

withPostgres("the source of a poll of a saved automation", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("sends each request once, and its poll is charged for what it asks a model", async () => {
    const replies = [
      { call: "send", input: { to: "the team" } },
      { call: "submit_response", input: { done: true } },
    ];
    const provider = await modelServer(...replies);
    const does = { sends: 1, asks: true, ends: "empty" } as const;
    const { asked, polled, pool, server } = await polledInstallation(url(), opening, { does, modelUrl: provider.url });
    const request = await asked();
    await expect(polled(request)).resolves.toMatchObject({ poll: { disposition: "empty" } });
    expect(server.calls.map(({ input }) => input)).toEqual([{ sent: 0 }, { to: "the team" }]);
    expect(provider.received).toHaveLength(2);
    const charge = { kind: "poll", id: request.decisionId, path: "0/1", used: tokens };
    expect((await pool.query(spend)).rows).toEqual([charge, charge]);
  });

  it.each(replacings)(
    "is refused $what, which ends the poll as superseded",
    async ({ does, replaces, at, sent = 1 }) => {
      const installation = await polledInstallation(url(), opening, { does });
      const { change, cursor, isFree, keyValues, polled, server, stored } = installation;
      server.meanwhile(() => (replaces ? replaces(installation) : change({ ends: "empty" })), at);
      await expect(polled()).resolves.toMatchObject({ state: "decided", poll: { disposition: "superseded" } });
      expect(server.calls).toHaveLength(sent);
      expect(await keyValues.get("notes", "k")).toBeUndefined();
      expect(await stored()).toEqual([{ disposition: "superseded", reason: null, started: false }]);
      expect([await cursor(), await isFree()]).toEqual([undefined, true]);
    },
  );

  it("asks no source whose connection is being replaced, which ends the poll as superseded", async () => {
    const { host, polled, querying, server } = await polledInstallation(url(), opening, { does: { sends: 1 } });
    const prepare = vi.spyOn(host.connections.gates, "prepare");
    querying(query => {
      // The poll is reserved by now, so the next that looks at the gates is the source.
      prepare.mockReturnValue(undefined);
      return query();
    });
    const asked = server.asked();
    await expect(polled()).resolves.toMatchObject({ state: "decided", poll: { disposition: "superseded" } });
    expect(server.asked()).toBe(asked);
    prepare.mockRestore();
  });
});
