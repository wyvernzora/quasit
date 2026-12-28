import { expect, it } from "vitest";

import { gitCatalog, overlaidCommit, parseOverlay } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit } from "../../../../test/git-fixture.js";
import { at, committed, task } from "../support/both.js";
import { formats, metadata } from "../support/workspace.js";

it("loads an overlay over a commit whose own files do not load, and refuses one that leaves them broken", async () => {
  const { repository, head } = await committed({ ...at("good", task), "bad/task.yaml": "description: Bad\n" });
  await expect(gitCatalog(formats, repository, head)).rejects.toMatchObject({ code: codes.invalid });
  const fixing = parseOverlay({ "tasks/bad/task.yaml": null }, formats);
  const loaded = await overlaidCommit(formats, repository, head, { overlay: fixing });
  expect([[...loaded.tasks.keys()], loaded.commit, loaded.files.has("good")]).toEqual([["good"], head, true]);
  const leaving = parseOverlay({ "tasks/good/task.txt": "changed" }, formats);
  await expect(overlaidCommit(formats, repository, head, { overlay: leaving })).rejects.toThrow(
    head.slice(0, 12) + ":tasks/bad/task.yaml: ",
  );
});

it("gives the tasks of a commit that holds the overlaid tree, named by the commit it lays over, with their files and directories", async () => {
  const { root, put, repository, head } = await committed(at("good", task));
  const overlay = parseOverlay({ "tasks/good/task.txt": "changed" }, formats);
  const overlaid = await overlaidCommit(formats, repository, head, { overlay });
  await put("good/task.txt", "changed");
  const { tasks } = await (await gitCatalog(formats, repository, commit(root))).snapshot();
  expect(overlaid).toEqual({
    tasks,
    commit: head,
    mounts: [],
    files: new Map([
      [
        "good",
        [
          { name: "task.yaml", text: metadata },
          { name: "task.txt", text: "changed" },
        ],
      ],
    ]),
    directories: new Map([["good", "tasks/good"]]),
  });
});
