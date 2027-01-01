import { expect, test } from "vitest";

import { settingsScreen } from "../../src/settings/use-document.js";

test("each screen that shows the settings is told apart, so switching between them reads the document again", () => {
  expect([
    settingsScreen("workflows"),
    settingsScreen("tasks"),
    settingsScreen("runs"),
    settingsScreen("connections"),
  ]).toEqual(["workflows", "tasks", "runs", "connections"]);
  // Notifications lists the document's problems, so opening it reads them again.
  expect(settingsScreen("notifications")).toBe("notifications");
  expect(settingsScreen("draft")).toBe("draft");
  expect(settingsScreen("dashboard")).toBeUndefined();
});
