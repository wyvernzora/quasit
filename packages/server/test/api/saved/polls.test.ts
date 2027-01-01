import { expect, it, vi } from "vitest";

import { readPoll } from "@quasit/api/internal";

import { decisions } from "../../support/durable/decisions.js";
import { apiOn, refusalOf } from "../../support/saved/api.js";
import { polledInstallation, runIdOf } from "../../support/saved/polling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const missing = { status: 404, code: "not_found" };

withPostgres("one poll of a saved workflow", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is told as it stands, with the run that it started", async () => {
    const installation = await polledInstallation(url(), opening);
    const { asked, polled, workflowId } = installation;
    const request = await asked();
    const runId = runIdOf(await polled(request));
    const { via } = await apiOn(installation);
    const { decisionId } = request;
    expect(await readPoll(decisionId, { via })).toEqual({ decisionId, workflowId, disposition: "admitted", runId });
    expect(await refusalOf(readPoll("gone", { via }))).toEqual(missing);
  });
});
