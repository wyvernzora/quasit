import { expect, it, vi } from "vitest";

import { readDraftCheck } from "@quasit/api/internal";

import { serveMcp } from "../../../../driver-mcp/test/mcp-server.js";
import { createTask } from "../../support/durable/saves.js";
import { changed, published, saved } from "../../support/saved/commands.js";
import { token } from "../../support/saved/operations.js";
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

const sendsQuoted = `import type { Context } from "./types.js";
export default async (input: object, { tools }: Context) => {
  await tools.send({ to: "QUOTED" });
  return {};
};
`;

it("tells the author what the compiler quotes, and the log its codes alone", async () => {
  const { url, db } = await ownDatabase();
  const schema = { type: "object" as const };
  const send = {
    definition: { name: "send", description: "", inputSchema: schema, outputSchema: schema },
    call: () => ({ content: [] }),
  };
  const mail = await serveMcp([send]);
  const first = await openedServer(url);
  const auth = { header: "authorization", secret: "token", account: "the team" };
  const connection = { op: "setConnection", name: "mail", driver: "mcp", address: mail.url, auth, tools: ["send"] };
  await changed(first.via, [connection, token]);
  await saved(first.via, [createTask("letter", sendsQuoted, [{ alias: "send", select: "mail/send" }])]);
  await published(first.via);
  await first.server.close();
  await asOfEarlierRelease(db);
  Object.assign(send.definition, { inputSchema: { type: "object", properties: { to: { enum: ["LISTED"] } } } });

  const { via, told, log } = await openedServer(url);
  await told({ level: "error", msg: "live task refused", code: "TS2322" });
  await saved(via, [
    createTask("other", sendsQuoted, [{ alias: "send", select: "mail/send" }]),
    createTask("duplicate", "const QUOTED = 1; const QUOTED = 2;\n"),
  ]);
  const messages = await vi.waitFor(
    async () => {
      const { last } = await readDraftCheck({ via });
      expect(last?.isCurrent).toBe(true);
      return last?.report.tasks.flatMap(({ findings }) => findings.map(({ message }) => message)).toSorted();
    },
    { timeout: 20_000, interval: 50 },
  );
  expect(messages).toEqual([
    "Identifier 'QUOTED' has already been declared",
    `Type '"QUOTED"' is not assignable to type '"LISTED"'.`,
  ]);
  expect(JSON.stringify(log)).not.toMatch(/QUOTED|LISTED/);
});
