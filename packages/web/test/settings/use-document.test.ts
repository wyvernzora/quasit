import { expect, test } from "vitest";

import { settingsKey, settingsScreen } from "../../src/settings/use-document.js";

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
  expect(settingsScreen("files")).toBeUndefined();
  expect(settingsScreen("dashboard")).toBeUndefined();
});

test("on the connections screen each connection's page is told apart, so opening another reads the document again", () => {
  expect(settingsKey({ view: "connections" })).toBe("connections");
  expect(settingsKey({ view: "connections", connection: "crm" })).toBe("connections/crm");
  expect(settingsKey({ view: "connections", connection: "tickets" })).toBe("connections/tickets");
  // Every other screen reads it as before, whatever else the address holds.
  expect(settingsKey({ view: "tasks", connection: "crm" })).toBe("tasks");
  expect(settingsKey({ view: "workflows" })).toBe("workflows");
  expect(settingsKey({ view: "files", connection: "crm" })).toBeUndefined();
});
