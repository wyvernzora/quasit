import { expect, test } from "vitest";

import { modeWord } from "../../../../src/task/test-panel/compare/outcome.js";

test("a call of a target the panel pinned reads Pinned, also when the server answered it as a fixed answer", () => {
  const pinned = new Set(["kv/get", "kv/del", "kv/put"]);
  const rows = [
    ["kv/get", "mocked", "Pinned"],
    ["kv/list", "mocked", "Mocked"],
    ["kv/set", "pinned", "Pinned"],
    // A pinned target's call with another input was made or refused, not answered.
    ["kv/del", "live", "Live"],
    ["kv/put", "refused", "Refused"],
    ["helpdesk/triage", undefined, "Live"],
  ] as const;
  expect(rows.map(([name, mode]) => modeWord({ name, ...(mode && { mode }) }, pinned))).toEqual(
    rows.map(([, , word]) => word),
  );
});
