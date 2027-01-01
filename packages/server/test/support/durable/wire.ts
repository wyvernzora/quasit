import { Agent, type ClientRequest } from "node:http";
import { Socket } from "node:net";

import { onTestFinished, vi } from "vitest";

import { type JsonObject, limitsFor } from "@quasit/core";

import { currentTerms } from "../../../dist/durable/admission/terms.js";
import { liveCalls } from "../../../dist/durable/discovery/dispatch.js";
import { discover } from "../../../dist/durable/discovery/list.js";
import type { RunConnections } from "../../../dist/durable/discovery/reach.js";
import { guardedHolder } from "../../../dist/durable/discovery/sending/drivers.js";
import type { Listing } from "../../../dist/durable/frames/kinds.js";
import { refuseOver } from "../../../dist/durable/host/clock.js";

import { runsTime, timeLeft } from "./clock.ts";
import { fenced } from "./fence.ts";
import { graphOf, taskOf } from "./graph.ts";
import { gate } from "./library.ts";
import type { OwnedRun } from "./local-changes.ts";
import { changeHost, type Send } from "./local-writes.ts";
import { readyConnections } from "./ready-connections.ts";
import { soon } from "./sending.ts";

/** Node's own types say nothing of this method, by which an agent finds or makes the socket of a request. */
interface Assigning {
  addRequest: (request: ClientRequest, ...rest: unknown[]) => void;
}

/** Keep each request that comes now from getting its connection, be it a used one or a new one, until this opens. */
export function holdSockets() {
  const held = gate();
  const agent = Agent.prototype as unknown as Assigning;
  const assign = agent.addRequest;
  const spy = vi.spyOn(agent, "addRequest").mockImplementation(function (this: Assigning, ...given) {
    void held.pass().then(() => {
      assign.apply(this, given);
    });
  });
  onTestFinished(() => {
    spy.mockRestore();
  });
  return held;
}

/** Keep each new connection to this port from being made until this opens. */
export function holdConnects(port: string) {
  const held = gate();
  // eslint-disable-next-line @typescript-eslint/unbound-method -- It is called on the socket that it was called on.
  const connect = Socket.prototype.connect;
  const spy = vi.spyOn(Socket.prototype, "connect").mockImplementation(function (this: Socket, ...given: unknown[]) {
    const isHeld = given.flat().some(one => String((one as { port?: unknown } | null)?.port) === port);
    if (!isHeld) {
      return Reflect.apply(connect, this, given) as unknown;
    }
    void held.pass().then(() => {
      Reflect.apply(connect, this, given);
    });
    return this;
  } as never);
  onTestFinished(() => {
    spy.mockRestore();
  });
  return held;
}

/** Keep each connection to this port that is given up now from being closed until this opens. */
export function holdCloses(port: string) {
  const held = gate();
  // eslint-disable-next-line @typescript-eslint/unbound-method -- It is called on the socket that it was called on.
  const close = Socket.prototype._destroy;
  const spy = vi.spyOn(Socket.prototype, "_destroy").mockImplementation(function (this: Socket, ...given) {
    const closing = String(this.remotePort) === port ? held.pass() : Promise.resolve();
    void closing.then(() => {
      close.apply(this, given);
    });
  });
  onTestFinished(() => {
    held.open();
    spy.mockRestore();
  });
  return held;
}

const never = new AbortController().signal;

interface Wiring {
  readonly connected?: (holder: RunConnections["holder"]) => RunConnections;
  /** Stands between the checks and the database. */
  readonly send?: Send;
}

/**
 * A run that another process executes, whose sources are asked and called from here, over the drivers of durable runs
 * to what listens on this machine. Every check is made in the database that has the run.
 */
export function wiredRun(
  world: OwnedRun,
  connections: JsonObject,
  targets: string[],
  { connected = readyConnections, send }: Wiring = {},
) {
  onTestFinished(runsTime.reset);
  const holder = guardedHolder(() => ({ value: "fake-credential" }));
  onTestFinished(() => holder.close());
  holder.apply(connections, { tasks: new Map(), mounts: [] });
  const root = taskOf("root", targets);
  const graph = graphOf(root);
  const policy = () => true;
  const terms = currentTerms(graph, { tools: [], policy, connections: holder });
  const reach = {
    connections: connected(holder),
    host: changeHost(world.database, world.pool, send),
    owner: () => world.owner,
    leases: () => [],
    reading: soon,
  };
  const stop = vi.fn<(reason: unknown) => void>();
  const late = new Set<Promise<unknown>>();
  const { fence, decide } = fenced(world.owner.id);
  const attempt = { clock: timeLeft(600_000), closing: never, late, checkOwner: () => Promise.resolve(), fence };
  const discovered = () =>
    discover(
      {
        ...attempt,
        graph,
        terms,
        limits: limitsFor(),
        policy,
        reach,
        stopping: fence.decided,
        park: () => new Promise(() => undefined),
      },
      never,
    );
  const decorate = liveCalls({ ...attempt, terms, tools: [], reach, policy, stop, handedOff: new Set() });
  /** Calls a tool as it was listed when the run began. */
  const call = (listing: readonly Listing[], target: string, input: JsonObject, signal: AbortSignal = never) => {
    const binding = root.manifest.tools?.find(tool => tool.target === target);
    const recorded = listing
      .flatMap(source => (source.status === "listed" ? source.tools : []))
      .find(({ contract }) => contract.name === target);
    if (!binding || !recorded) {
      throw new Error(`Nothing lists ${target}`);
    }
    const tool = { ...recorded, execute: () => Promise.reject(new Error("A recorded tool cannot run")) };
    return decorate(root, binding, tool).execute(input, signal, () => {
      refuseOver(attempt.clock);
    });
  };
  const cancellation = { decided: fence.decided, isClosed: fence.isClosed, decide };
  return { call, discovered, late, stops: () => stop.mock.calls, cancellation };
}
