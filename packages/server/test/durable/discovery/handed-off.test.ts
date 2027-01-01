import type { Socket } from "node:net";

import { expect, onTestFinished } from "vitest";

import { codes } from "@quasit/core";

import { ok, servePeer } from "../../../../connections/test/support/peer.js";
import { guardedHolder } from "../../../dist/durable/discovery/sending/drivers.js";
import { runsTime } from "../../support/durable/clock.ts";
import { savedBody } from "../../support/durable/forged.ts";
import { taskOf } from "../../support/durable/graph.ts";
import { gate } from "../../support/durable/library.ts";
import { reachOver } from "../../support/durable/reach.ts";
import { contentHost } from "../../support/durable/sending.ts";
import { outputOfRun, type Server, settled, startSourced } from "../../support/durable/sourced.ts";
import { durableTest } from "../../support/durable/test.ts";
import { holdConnects } from "../../support/durable/wire.ts";

const childMs = 2_000;
const post = { method: "POST", path: "/orders", body: { n: 1 } };

interface Case {
  readonly when: string;
  readonly isHeld?: boolean;
  readonly isCheckHeld?: boolean;
  /** The child returns at once, and waits for nothing that it began. */
  readonly isLeft?: boolean;
  readonly reply?: (socket: Socket) => void;
  readonly requests: number;
  readonly mark?: true;
}

const cases: Case[] = [
  { when: "waits for its connection", isHeld: true, requests: 0 },
  { when: "waits for its check", isCheckHeld: true, requests: 0 },
  { when: "waits for the answer", requests: 1, mark: true },
  {
    when: "gets a whole answer too late",
    reply: socket => {
      // No timer is called for it.
      runsTime.block(childMs);
      socket.write(ok);
    },
    requests: 1,
    mark: true,
  },
  { when: "waits for its connection", isLeft: true, isHeld: true, requests: 0 },
  { when: "waits for the answer", isLeft: true, requests: 1, mark: true },
];

const endings = cases.map(given => ({ ...given, end: given.isLeft ? "whose task returns" : "whose time ends" }));

durableTest.for(endings)("a call $end as it $when is recorded with whether it was sent", async (given, { durable }) => {
  onTestFinished(runsTime.reset);
  const { isHeld = false, isCheckHeld = false, isLeft = false, reply, requests, mark } = given;
  const arrived = Promise.withResolvers<undefined>();
  const peer = await servePeer("http", socket => {
    arrived.resolve(undefined);
    reply?.(socket);
  });
  const held = isHeld ? holdConnects(peer.url().port) : undefined;
  const holder = guardedHolder(() => ({ value: "fake-credential" }));
  onTestFinished(() => holder.close());
  onTestFinished(() => held?.open());
  holder.apply({ desk: { driver: "http", baseUrl: String(peer.url()) } }, { tasks: new Map(), mounts: [] });
  const check = gate();
  const holdPermission = () => check.pass().then(() => true);
  const server: Server = {
    reach: reachOver(holder, isCheckHeld ? { ...contentHost, holdPermission } : contentHost),
    connections: holder,
    tools: [],
    policy: () => true,
    checkOwner: () => Promise.resolve(),
  };
  const tasks = [
    taskOf("root", ["child"]),
    taskOf("child", ["desk/request"], { limits: { timeoutMs: isLeft ? 20_000 : childMs } }),
  ];
  const id = await startSourced(durable, server, tasks, {
    handlers: {
      root: async ({ call }) => {
        const child = await settled(call("child", {}));
        // The run ends only once its check has.
        check.open();
        return { child };
      },
      child: async ({ call }) => {
        const called = call("desk_request", post);
        if (!isLeft) {
          return called;
        }
        called.catch(() => undefined);
        await (held ? expect.poll(held.come).toBe(1) : arrived.promise);
        return {};
      },
    },
  });
  // The root can go on, and is told no more than that.
  await expect(outputOfRun(durable, id)).resolves.toEqual({ child: isLeft ? {} : { refused: "without a reason" } });
  // It came to what it was to wait for.
  expect([held?.come() ?? 0, check.come()]).toEqual([Number(isHeld), Number(isCheckHeld)]);
  const result = await savedBody({ id, step: 6, head: { kind: "result", path: "0/0/0" } });
  expect(result).toMatchObject({ error: isLeft ? codes.cancelled : codes.timeout });
  expect("handedOff" in result ? result.handedOff : undefined).toBe(mark);
  expect(peer.parts).toHaveLength(requests);
});
