import { expect, test } from "vitest";

import { ApiError } from "../../../src/api/client.js";
import { faultsOf, placed } from "../../../src/automations/change/faults.js";

const refused = (details: object) => new ApiError(422, "refused", "refused", { ...details });
const nameOf = (id: string) => ({ mail: "mail", w1: "daily", w2: "weekly", t1: "find", t2: "sort" })[id];

test.each([
  [{ reason: "malformed", pointer: "/changes/0/name" }, { name: "This is not valid." }],
  [{ rejections: [{ code: "schedule_invalid" }] }, "The expression or the time zone is not valid, or never comes due."],
  [
    { refusals: [{ code: "no_grant", kind: "connection", id: "mail", tool: "send", automationId: "w2" }] },
    "Switch off weekly first. Tasks may not call send of mail.",
  ],
  [
    {
      rejections: [
        { code: "unverified_task", kind: "task", id: "t1", automationId: "w1" },
        { code: "unverified_task", kind: "task", id: "t1", automationId: "w2" },
        { code: "blocked_task", kind: "task", id: "t2", automationId: "w2" },
        { code: "unverified_task", kind: "task", id: "t2", automationId: null },
      ],
    },
    "Switch off daily and weekly first. Not all of find could be checked. 1 more reason. " +
      "The task told about failures: Not all of sort could be checked.",
  ],
  [{ rejections: [{ code: "of_tomorrow" }] }, "The server refused this: of_tomorrow"],
])("%j is told in words, at its field if it has one", (details, told) => {
  const faults = faultsOf(refused(details), nameOf);
  const at = placed(faults, ({ pointer }) => pointer?.split("/").at(-1));
  expect(at).toEqual(typeof told === "string" ? { errors: {}, refused: told } : { errors: told });
});
