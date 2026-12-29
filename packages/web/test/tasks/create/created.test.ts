import { expect, test } from "vitest";

import { ApiError } from "../../../src/api/client.js";
import { created, createdText, refusedCreation, takeCreated } from "../../../src/tasks/create/created.js";

test("a created task's page says so once, and no other task's does", () => {
  created("ops/new");
  expect(takeCreated("ops/other")).toBe(false);
  expect(takeCreated("ops/new")).toBe(true);
  expect(takeCreated("ops/new")).toBe(false);
});

test("the news names the task and its set, and that Published stays as it is", () => {
  expect(createdText("ops/daily/new")).toBe("Created new in ops/daily, in the draft. Published is unchanged.");
  expect(createdText("new")).toBe("Created new in the draft. Published is unchanged.");
});

test("a creation refused as the draft changed says so, and any other failure says why", () => {
  expect(refusedCreation("ops/new", new ApiError(409, "conflict", "The draft changed"))).toBe(
    "The draft was changed elsewhere, and the task new was not created.",
  );
  expect(refusedCreation("ops/new", new TypeError("Failed to fetch"))).toBe(
    "The server did not answer, so the change may not be saved.",
  );
});
