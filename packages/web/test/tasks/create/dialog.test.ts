import { expect, test } from "vitest";

import { markup, textOf } from "../../support/markup.js";
import { connectionOf, openedSettings } from "../../support/settings-api.js";

test("the dialog says that no set of tasks can have the name of a connection", async () => {
  await openedSettings({ connections: [connectionOf()] });
  const { NewTaskDialog } = await import("../../../src/tasks/create/dialog.js");
  const given = { taken: [], waiting: false, onCreate: () => undefined, onClose: () => undefined };
  const shown = (set: string) => textOf(markup(NewTaskDialog, { ...given, set }));
  const why = "There is a connection called mail, whose tools have names that start with mail/. Choose another set.";
  expect(shown("mail")).toContain(why);
  expect(shown("mail-old")).not.toContain("There is a connection");
});
