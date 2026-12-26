import { expect, it } from "vitest";

import { gitCatalog, overlaidCommit, parseOverlay } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { at, committed, task } from "./both.js";
import { formats } from "./workspace.js";

it("loads an overlay over a commit whose own files do not load, and refuses one that leaves them broken", async () => {
  const { repository, head } = await committed({ ...at("good", task), "bad/task.yaml": "description: Bad\n" });
  await expect(gitCatalog(formats, repository, head)).rejects.toMatchObject({ code: codes.invalid });
  const fixing = parseOverlay({ "tasks/bad/task.yaml": null }, formats);
  const loaded = await overlaidCommit(formats, repository, head, fixing);
  expect([[...loaded.tasks.keys()], loaded.commit, loaded.files.has("good")]).toEqual([["good"], head, true]);
  const leaving = parseOverlay({ "tasks/good/task.txt": "changed" }, formats);
  await expect(overlaidCommit(formats, repository, head, leaving)).rejects.toThrow(
    head.slice(0, 12) + ":tasks/bad/task.yaml: ",
  );
});

it("gives what the commit catalog's own overlaid load gives", async () => {
  const { repository, head } = await committed(at("good", task));
  const overlay = parseOverlay({ "tasks/good/task.txt": "changed" }, formats);
  const catalog = await gitCatalog(formats, repository, head);
  expect(await overlaidCommit(formats, repository, head, overlay)).toEqual(await catalog.overlaid(overlay));
});
