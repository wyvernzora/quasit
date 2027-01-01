import { expect, it } from "vitest";

import { acknowledge } from "../../../src/saved/review/acknowledge.js";
import { readBasis } from "../../../src/saved/publish/select.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTasks } from "../../support/durable/saves.js";
import { opened, reviewWorkspace, unable } from "../../support/saved/reviewing.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("acknowledging", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("accepts for its actor what the review requires, and nothing else", async () => {
    const workspace = await reviewWorkspace(url(), opening);
    const { reviewing } = workspace;
    const ids = Object.values(await createTasks(workspace, ["a", "b"])).map(({ taskId }) => taskId);
    const { reviewId } = opened(await workspace.open());
    const ann = { reviewId, actor: "ann" };
    const refused = (reason: string) => ({ state: "refused", reason });
    expect(await acknowledge(reviewing, ann, [])).toEqual(refused("unfinished"));

    const examined = await workspace.examine(reviewId, { check: unable(...ids) });
    const edges = ids.sort().map(taskId => ({ taskId, tool: "send", basis: "pinned" }));
    expect(examined).toMatchObject({ view: { required: edges, acknowledged: [] } });
    const [one = "", other = ""] = examined.state === "finished" ? examined.view.required.map(({ id }) => id) : [];
    expect(one).not.toBe(other);
    expect(await acknowledge(reviewing, ann, [one, "broken"])).toEqual(refused("unknown_item"));
    expect(await acknowledge(reviewing, { reviewId, actor: "ben" }, [one])).toEqual(refused("not_found"));
    expect(await acknowledge(reviewing, ann, [one])).toEqual({ state: "acknowledged", acknowledged: [one] });
    const command = await workspace.publicationCommand({ reviewId });
    expect(await workspace.select(command)).toMatchObject({ state: "conflict", reason: "acknowledgement" });
    const { review } = await workspace.finished();
    const ofOther = await readBasis(reviewing, await workspace.publicationCommand({ reviewId: review.reviewId }));
    expect(await workspace.select(command, ofOther)).toMatchObject(refused("unfinished"));
    const both = { state: "acknowledged", acknowledged: [one, other].sort() };
    expect(await acknowledge(reviewing, ann, [other, one])).toEqual(both);
    expect(await workspace.select(await workspace.publicationCommand({ reviewId }))).toMatchObject({ state: "ready" });
    workspace.publishers.delete("ann");
    expect(await acknowledge(reviewing, ann, [one])).toEqual(refused("unauthorized"));
  });
});
