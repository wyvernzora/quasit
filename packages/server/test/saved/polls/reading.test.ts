import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import { type Does, polledInstallation } from "../../support/saved/polling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const droppings = [
  { what: "once", task: "watch", times: 1, stored: { disposition: "empty", reason: null } },
  {
    what: "until its time is over",
    task: "hasty",
    times: Infinity,
    stored: { disposition: "failed", reason: "timeout" },
  },
];

withPostgres("the source of a poll that is being read", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const does: Does = { ends: "empty" };

  it.each(droppings)("waits for a database whose connection is dropped $what", async ({ task, times, stored }) => {
    const installation = await polledInstallation(url(), opening, { does, task });
    let dropped = 0;
    installation.querying(query => {
      dropped += 1;
      return dropped > times ? query() : Promise.reject(new Error("Connection terminated unexpectedly"));
    });
    await installation.polled();
    expect(await installation.stored()).toEqual([{ ...stored, started: false }]);
  });

  it("is not read if its poll was stopped while another one was", async () => {
    const { asked, other, polls, querying, stored } = await polledInstallation(url(), opening, { does });
    const turn = Promise.withResolvers<undefined>();
    const queries: string[] = [];
    querying(async (query, text) => {
      queries.push(text);
      await turn.promise;
      return query();
    });
    const first = polls.poll(await asked());
    await vi.waitFor(() => {
      expect(queries).toHaveLength(1);
    }, 20_000);
    const request = await asked(await other());
    const second = polls.poll(request);
    await vi.waitFor(async () => {
      expect(await stored()).toHaveLength(2);
    }, 20_000);
    await polls.stop(request.decisionId);
    turn.resolve(undefined);
    await expect(first.answer).resolves.toMatchObject({ poll: { disposition: "empty" } });
    await expect(second.answer).resolves.toMatchObject({ poll: { disposition: "cancelled" } });
    expect(queries.filter(text => text === queries[0])).toHaveLength(1);
  });
});
