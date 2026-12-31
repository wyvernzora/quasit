import { expect } from "vitest";

import { longGraceMs, promptly } from "../support/durable/closing.ts";
import { taskOf } from "../support/durable/graph.ts";
import { outline, patience, statusOf } from "../support/durable/hosted.ts";
import { gate } from "../support/durable/library.ts";
import { scripted } from "../support/durable/scripted.ts";
import { outputOfRun, startSourced } from "../support/durable/sourced.ts";
import { durableTest } from "../support/durable/test.ts";
import type { Handler } from "../support/durable/world.ts";

durableTest("a run whose root answered as the runs closed is left to the next launch", async ({ durable }) => {
  const root: Handler = () => Promise.resolve({ answered: true });
  const held = gate();
  const { connections } = scripted({});
  const server = { connections, tools: [], policy: () => true, checkOwner: () => Promise.resolve() };
  const id = await startSourced(durable, server, [taskOf("root", [])], {
    handlers: { root },
    disposing: held.pass,
  });
  await expect.poll(async () => (await outline(durable.database, id)).at(-1), patience).toMatch(/0:close$/);
  await expect.poll(held.come, patience).toBe(1);
  const steps = await outline(durable.database, id);
  const closed = durable.runs().close(longGraceMs);
  held.open();
  expect(await promptly(closed)).toEqual({ status: "stopped" });
  expect(await statusOf(durable.database, id)).toBe("PENDING");
  await durable.launch();
  durable.runs().ready();
  await expect(outputOfRun(durable, id)).resolves.toEqual({ answered: true });
  expect(await outline(durable.database, id)).toEqual(steps);
});
