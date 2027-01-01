import { expect, test } from "vitest";

import { buttonWords, versionSub } from "../../src/version/words.js";

const since = new Date(2026, 11, 12, 17, 5).getTime();
const live = { version: "4", since };

test.each([
  [live, "Version 4, 12 Dec, 17:05"],
  [{ version: "4", since: new Date(2025, 11, 12, 17, 5).getTime() }, "Version 4, 12 Dec 2025, 17:05"],
  [{ version: "4" }, "Version 4"],
  [{ version: "0", since }, "Nothing published yet"],
])("tells what is live and since when: %o", (version, words) => {
  expect(versionSub(version, since)).toBe(words);
});

test.each([
  [{ value: 0 }, undefined, "Published", "Version 4, 12 Dec, 17:05"],
  [{ value: 1 }, undefined, "Draft", "1 changed task"],
  [{}, undefined, "Published", "Version 4, 12 Dec, 17:05"],
  [{ error: "unavailable" }, undefined, "Published", "Draft not read"],
  [{ value: 1, error: "unavailable" }, undefined, "Draft", "Draft not read"],
  [{ value: 1 }, "unavailable", "Draft", "Version not read"],
])("names the draft with its changes, and says what was not read: %o, %s", (changed, unread, label, sub) => {
  expect(buttonWords({ changed, version: live, unread }, since)).toMatchObject({ label, sub });
});
