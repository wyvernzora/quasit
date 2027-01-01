import { expect, test } from "vitest";

import { markup } from "../support/markup.js";
import { unreadWorkspace } from "../support/settings-api.js";

test("a list of connections that could not be read tells it once", async () => {
  await unreadWorkspace();
  const { ConnectionList } = await import("../../src/connections/list.js");
  const html = markup(ConnectionList, { onAdd: () => undefined });
  expect(html.match(/role="alert"/g)).toHaveLength(1);
});
