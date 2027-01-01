import { it, vi } from "vitest";

import { createTask } from "../../support/durable/saves.js";
import { published, saved } from "../../support/saved/commands.js";
import {
  asOfEarlierRelease,
  claimedByAnother,
  exhaustedFor,
  openedServer,
  ownDatabase,
} from "../../support/server/saved.js";

vi.setConfig({ testTimeout: 60_000 });

/** Each pause of the server takes a twentieth of its time. */
vi.mock("node:timers/promises", async original => {
  const real = await original<typeof import("node:timers/promises")>();
  const sleep: typeof real.setTimeout = (ms = 0, ...others) => real.setTimeout(ms / 20, ...others);
  return { ...real, setTimeout: sleep };
});

it("checks live tasks again that a server which died had claimed, and that failed after that", async () => {
  const { url, db } = await ownDatabase();
  const first = await openedServer(url);
  await saved(first.via, [createTask("plain", "export default () => ({});\n")]);
  await published(first.via);
  await first.server.close();
  await claimedByAnother(db);
  await asOfEarlierRelease(db);

  const { told } = await openedServer(url);
  await told({ level: "error", msg: "live task refused", code: "busy" });
  await exhaustedFor(db, 5_000);
  await told({ level: "info", msg: "live tasks checked again" });
});
