import { expect, test } from "vitest";

import { settingsScreen } from "../src/use-settings.js";

test("each screen that shows the settings is told apart, so switching between them reads the document again", () => {
  expect([settingsScreen("workflows"), settingsScreen("tasks"), settingsScreen("runs")]).toEqual([
    "workflows",
    "tasks",
    "runs",
  ]);
  // Notifications lists the document's problems, so opening it reads them again.
  expect(settingsScreen("notifications")).toBe("notifications");
  expect(settingsScreen("files")).toBeUndefined();
  expect(settingsScreen("dashboard")).toBeUndefined();
});
