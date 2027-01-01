import { expect, it } from "vitest";

import { authorityKeys } from "../../../src/saved/admit/access.js";
import { runTerms } from "../../../src/saved/admit/terms.js";
import { liveTasks } from "../../../src/saved/activate/effect/live-tasks.js";
import { situationOf } from "../../../src/saved/activate/effect/situation.js";
import { authorityRows } from "../../../src/store/saved/operations/authorities.js";
import { activatedPair, heldSecrets } from "../../../src/store/saved/operations/live.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { completed, madeBy, mail, operatingWorkspace, token } from "../../support/saved/operations.js";
import { id } from "../../support/saved/saving.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("the access that a run is given", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** A live task that sends mail, and a connection whose tools can be granted in other words. */
  async function sending() {
    const { pool, change, settings, offer, publishTasks } = await operatingWorkspace(url(), opening);
    const [connectionId = ""] = madeBy(completed(await change([mail, token])).result);
    offer(connectionId, "mail");
    const { notify } = await publishTasks([createTask("notify", undefined, [{ alias: "send", select: "mail/send" }])]);
    const root = id(notify?.taskId ?? "");

    /** What a run would be admitted with now. */
    async function admitted() {
      const { rows } = await pool.query("SELECT live_activation AS id FROM quasit_workspace");
      const { snapshotId } = await activatedPair(pool, (rows as { id: string }[])[0]?.id ?? "");
      const tasks = await liveTasks(pool, snapshotId, [root]);
      const situation = situationOf(await settings(), tasks, [], await heldSecrets(pool));
      const authorities = await authorityRows(pool, authorityKeys(situation, root));
      const outcome = runTerms({ situation, checked: [...tasks.values()], authorities }, { kind: "live", root });
      return outcome.state === "allowed"
        ? outcome.terms.authorities.map(({ subjectId, generation }) => [subjectId, generation])
        : outcome.refusals.map(({ code }) => code);
    }
    return {
      connectionId,
      admitted,
      granted: async (tools: "all" | readonly string[]) => {
        completed(await change([{ ...mail, connectionId, tools }]));
        return admitted();
      },
    };
  }

  it("is counted anew each time that it is given, also where the settings read the same again", async () => {
    const { connectionId, admitted, granted } = await sending();
    const given = (tool: string | null, generation: string) => [
      [connectionId, "1"],
      [JSON.stringify([connectionId, tool]), generation],
    ];
    expect(await admitted()).toEqual(given("send", "1"));
    expect(await granted("all")).toEqual(given(null, "1"));
    expect(await granted(["send"])).toEqual(given("send", "3"));
    expect(await granted([])).toEqual(["no_grant"]);
    expect(await granted(["send"])).toEqual(given("send", "5"));
    expect(await granted("all")).toEqual(given(null, "3"));
  });
});
