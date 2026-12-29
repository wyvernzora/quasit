import { expect, test } from "vitest";

import type { SettingsAnswer } from "../../src/settings/document.js";
import { unansweredText } from "../../src/workflows/actions.js";
import { settingsOf } from "../support/settings.js";

const answer: SettingsAnswer = { version: 3, settings: settingsOf(), problems: [] };

test("a write with no answer says the settings were read again, or why they could not be", () => {
  expect(unansweredText({ answer })).toBe("The server did not answer, so the settings were read again.");
  expect(unansweredText({ error: "unavailable" })).toBe(
    "The server did not answer, and the settings could not be read again: unavailable",
  );
});
