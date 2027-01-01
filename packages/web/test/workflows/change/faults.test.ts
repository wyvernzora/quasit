import { expect, test } from "vitest";

import { ApiError } from "../../../src/api/client.js";
import { faultsOf, placed } from "../../../src/workflows/change/faults.js";

const refused = (details: object) => new ApiError(422, "refused", "refused", { ...details });
const nameOf = (id: string) => ({ mail: "mail", w2: "weekly" })[id];

test.each([
  [{ reason: "malformed", pointer: "/changes/0/name" }, { name: "This is not valid." }],
  [{ rejections: [{ code: "schedule_invalid" }] }, "The expression or the time zone is not valid, or never comes due."],
  [
    { refusals: [{ code: "no_grant", kind: "connection", id: "mail", tool: "send", workflowId: "w2" }] },
    "weekly: Tasks may not call send of mail.",
  ],
  [{ rejections: [{ code: "of_tomorrow" }] }, "The server refused this: of_tomorrow"],
])("%j is told in words, at its field if it has one", (details, told) => {
  const faults = faultsOf(refused(details), nameOf);
  const at = placed(faults, ({ pointer }) => pointer?.split("/").at(-1));
  expect(at).toEqual(typeof told === "string" ? { errors: {}, refused: told } : { errors: told });
});
