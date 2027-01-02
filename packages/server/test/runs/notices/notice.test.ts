import { expect, it } from "vitest";

import { notificationIdOf } from "../../../src/runs/notices/notice.js";

it("gives the run that tells of a broken automation the ID that an earlier release gave it", () => {
  expect(notificationIdOf({ kind: "workflow", subject: "w1", episode: "1" })).toBe(
    "96d9341d8fe1ba60e763e54f07b4108a79c23841c0a9830e80c2c472a79f9f71",
  );
});
