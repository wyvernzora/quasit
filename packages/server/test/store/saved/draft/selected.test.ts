import { expect, it } from "vitest";

import { memberPage, type MemberPlace } from "../../../../src/store/saved/draft/selected.js";
import { withPostgres } from "../../../support/store/database.js";

import { draftTables, storeSnapshot } from "./fixture.js";

withPostgres("the members of a set", url => {
  it("come in pages, each once, the cases before the tasks, wherever a page ends", async () => {
    const { session, observer } = await draftTables(url());
    const tasks = ["a", "B", "c"].map(task => ({ id: task, name: `of ${task}` }));
    await storeSnapshot(session, "d1", {
      tasks,
      cases: ["x", "Y", "z"].map(one => ({ id: one, taskId: "a", name: one })),
    });
    for (const size of [1, 2, 3, 4]) {
      const listed: MemberPlace[] = [];
      let page = await memberPage(observer, "d1", undefined, size);
      while (page.length > 0 && listed.length <= 6) {
        listed.push(...page);
        page = await memberPage(observer, "d1", listed.at(-1), size);
      }
      const ids = (kind: string) => listed.filter(member => member.kind === kind).map(({ id }) => id);
      expect(listed.map(({ kind }) => kind)).toEqual(["case", "case", "case", "task", "task", "task"]);
      expect([ids("case").toSorted(), ids("task").toSorted()]).toEqual([
        ["Y", "x", "z"],
        ["B", "a", "c"],
      ]);
    }
  });
});
