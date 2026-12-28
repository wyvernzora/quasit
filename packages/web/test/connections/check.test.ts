import { expect, test } from "vitest";

import { checkText, readAll } from "../../src/connections/check.js";

const answered = { contracts: { data: {} }, settings: { answer: {} }, secrets: { data: {} }, tasks: { data: {} } };

test("Check again says the connection works only when every read it made answered", () => {
  expect(checkText({ time: "09:30", name: "crm", state: { state: "working" }, secret: undefined }, answered)).toBe(
    "Checked again at 09:30: crm works.",
  );
  // A read of the settings already in flight is not one the check made.
  expect(
    checkText(
      { time: "09:30", name: "crm", state: { state: "working" }, secret: undefined },
      { ...answered, settings: undefined },
    ),
  ).toBe("Checked again at 09:30: crm works.");
});

test("Check again names what could not be read, and never then that the connection works", () => {
  const working = { state: "working" } as const;
  expect(
    checkText(
      { time: "09:30", name: "crm", state: working, secret: undefined },
      { ...answered, contracts: { error: "offline" } },
    ),
  ).toBe("Could not check crm: the contracts could not be read.");
  expect(
    checkText(
      { time: "09:30", name: "crm", state: working, secret: undefined },
      { ...answered, settings: { error: "a" }, secrets: { error: "b" } },
    ),
  ).toBe("Could not check crm: the settings and the secrets could not be read.");
  expect(
    checkText(
      { time: "09:30", name: "crm", state: working, secret: undefined },
      {
        contracts: { error: "a" },
        settings: { error: "b" },
        secrets: { error: "c" },
        tasks: { error: "d" },
      },
    ),
  ).toBe("Could not check crm: the contracts, the settings, the secrets and the tasks could not be read.");
  expect(
    checkText(
      { time: "09:30", name: "crm", state: working, secret: undefined },
      { ...answered, tasks: { error: "offline" } },
    ),
  ).toBe("Could not check crm: the tasks could not be read.");
});

test("Check again waits for every read it starts, the tasks' included", async () => {
  let answerTasks: (value: object) => void = () => undefined;
  const tasks = new Promise<object>(resolve => {
    answerTasks = resolve;
  });
  let settled = false;
  const all = readAll({
    settings: () => Promise.resolve({ answer: {} }),
    contracts: () => Promise.resolve({ data: {} }),
    secrets: () => Promise.resolve({ data: {} }),
    tasks: () => tasks,
  }).then(reads => {
    settled = true;
    return reads;
  });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(settled).toBe(false);
  answerTasks({ error: "offline" });
  const reads = await all;
  expect(reads.tasks).toEqual({ error: "offline" });
  expect(checkText({ time: "09:30", name: "crm", state: { state: "working" }, secret: undefined }, reads)).toBe(
    "Could not check crm: the tasks could not be read.",
  );
});
