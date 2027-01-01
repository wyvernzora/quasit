import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { flushCompileCache } from "node:module";
import { type AddressInfo, createServer as createTcpServer, Socket } from "node:net";
import { fileURLToPath } from "node:url";

import { DBOS } from "@dbos-inc/dbos-sdk";

import { asAdmin, databaseUrl } from "../store/admin.ts";
import { localChange, localChangePool } from "../../../dist/durable/local-change.js";
import { openDurableRuns, type RunFilter, type RunStart } from "../../../dist/durable/runs.js";
import type { RunBody } from "../../../dist/durable/workflow.js";

import { killIn } from "./changing.ts";
import { fakeClock } from "./clock.ts";
import { type Cut, cutRun, reachedCut, skipTime } from "./cutting.ts";
import type { Fate } from "./commits.ts";
import { cancellationsOf } from "./deciding.ts";
import { greeting } from "./greeting.ts";
import { type HostedOptions, openHostedWorker } from "./hosting.ts";
import { recordInLent } from "./lent-journals.ts";
import { begun } from "./recorded.ts";
import { openSavedWorker, type SavedHosting } from "./saved-hosting.ts";
import { type LaunchOptions, log, openDurableWorker, reopenDurableWorker } from "./worker.ts";
import { events } from "./world.ts";

/** The other end of `child.ts`: a process with a durable worker of its own, which does what its parent sends. */
let worker:
  | (Awaited<ReturnType<typeof reopenDurableWorker>> & { close?: () => Promise<void>; leases?: object; asked?: object })
  | undefined;

/** Every socket, of TLS too, connects with this method, and says each address it tries. */
const dialled: string[] = [];
// eslint-disable-next-line @typescript-eslint/unbound-method
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (this: Socket, ...given: Parameters<Socket["connect"]>) {
  this.on("connectionAttempt", (address, port) => {
    dialled.push(`${address}:${String(port)}`);
  });
  return connect.apply(this, given);
} as Socket["connect"];

/** How many sandboxes this process has started, each of which has a thread of its own. */
let sandboxes = 0;
process.on("worker", () => {
  sandboxes += 1;
});

const launchFailure = new Error("The SDK did not launch");

/** The time as the durable runs see it, for a launch that is given a time to begin at. */
const clock = fakeClock();

/** Options as they come from the parent, which can send no clock and no body, but the URL of a module with a `bodyOf`. */
type SentOptions = Omit<LaunchOptions, "clock"> & { beginsAt?: number; bodyFrom?: string };

/** Loads the module before the launch, after which the library takes no workflow. */
async function openWith(database: string, { bodyFrom }: SentOptions = {}): Promise<typeof openDurableRuns | undefined> {
  if (bodyFrom === undefined) {
    return undefined;
  }
  const { bodyOf } = (await import(bodyFrom)) as { bodyOf: (database: string) => RunBody };
  return options => openDurableRuns({ ...options, body: bodyOf(database) });
}

function launchOptions({ beginsAt, ...options }: SentOptions = {}): LaunchOptions {
  if (beginsAt === undefined) {
    return options;
  }
  clock.set(beginsAt);
  return { ...options, clock };
}

const greet = async (id: string) => (await DBOS.startWorkflow(greeting, { workflowID: id })(id)).getResult();

const runs = () => {
  if (!worker) {
    throw new Error("The process has no worker");
  }
  return worker.runs();
};

const cancellations = () => cancellationsOf(worker?.database ?? "");

const commands = {
  open: async (database: string, options?: SentOptions) => {
    worker = await openDurableWorker(database, launchOptions(options), await openWith(database, options));
  },
  /** Open a worker on a database that another process created. */
  reopen: async (database: string, options?: SentOptions) => {
    worker = await reopenDurableWorker(database, launchOptions(options), await openWith(database, options));
  },
  /** Open the server's own host of durable runs on a database that has the server's tables. */
  host: async (database: string, options?: HostedOptions) => {
    worker = await openHostedWorker(database, options);
  },
  /** Open the server's own host of saved runs on an installation that another process has opened. */
  savedHost: async (_: string, options: SavedHosting) => {
    worker = await openSavedWorker(options);
  },
  cut: (id: string, cut: Cut = {}) => {
    cutRun(id, cut);
  },
  reached: reachedCut,
  skipTime,
  sandboxes: () => sandboxes,
  /** How many leases on its connections the host took, and how many it gave back. */
  leases: () => worker?.leases,
  /** How often the host read stored tasks and saved steps, and how many steps it began. */
  asked: () => worker?.asked,
  /** Let this many milliseconds pass on the clock of the durable runs. */
  advance: (ms: string) => {
    clock.advance(Number(ms));
  },
  armed: () => clock.armed(),
  /** Fail to open the runs after the library is launched, then hold them. Answers the failure. */
  failThenHold: async (database: string) => {
    const after = () => {
      throw new Error("The clock is broken");
    };
    const options = { url: databaseUrl(database), body: () => Promise.resolve(""), log, pollingIntervalMs: 20 };
    const failing = openDurableRuns({ ...options, clock: { ...clock, after } });
    const failure = await failing.then(() => undefined, String);
    await openDurableRuns({ ...options, hold: true });
    return failure;
  },
  /** Close, with a grace, in the same turn as cancelling, and answer what the cancellation had come to when it ended. */
  cancelAndClose: async (id: string) => {
    const cancelled = runs()
      .cancel(id)
      .catch((error: unknown) => String(error));
    await runs().close(10_000);
    return Promise.race([cancelled, Promise.resolve("unsettled")]);
  },
  killIn,
  changeOutsideRun: () => localChange("outside", () => Promise.resolve("changed")),
  delete: (id: string) => DBOS.deleteWorkflow(id),
  state: () => runs().state,
  cancel: (id: string) => runs().cancel(id),
  /** Commit the request that the run be cancelled. */
  askToCancel: (id: string, fates?: Fate[]) => cancellations().ask(id, fates),
  /** Decide the request that the run be cancelled. */
  decideCancellation: (id: string, fates?: Fate[]) => cancellations().decide(id, fates),
  openFailing: (database: string) => openDurableWorker(database, {}, () => Promise.reject(launchFailure)),
  /** The drop that follows this failure fails too: the database is gone. */
  openFailingWithoutDatabase: (database: string) =>
    openDurableWorker(database, {}, async () => {
      await asAdmin(`DROP DATABASE ${database} WITH (FORCE)`);
      throw launchFailure;
    }),
  /** Launch the library as a login the server refuses. */
  openRefused: async (url: string, options?: LaunchOptions) => {
    await openDurableRuns({ url, body: () => Promise.resolve(""), log, ...options });
  },
  /** Launch while the server that local changes connect to accepts connections and stays silent. */
  openStalled: async (database: string) => {
    const silent = createTcpServer().listen(0, "127.0.0.1");
    await once(silent, "listening");
    const url = `postgres://nobody@127.0.0.1:${String((silent.address() as AddressInfo).port)}/none`;
    // The launch would set the URL it is given.
    Object.defineProperty(localChangePool, "connectionString", { get: () => url, set: () => undefined });
    await openDurableRuns({ url: databaseUrl(database), body: () => Promise.resolve(""), log });
  },
  ready: () => {
    runs().ready();
  },
  start: (id: string, run?: Partial<RunStart>) =>
    runs().start({ id, input: id, timeoutMs: 600_000, attributes: {}, ...run }),
  result: (id: string) => runs().result(id),
  list: (_: string, filter: RunFilter = {}) => runs().list(filter),
  listOtherEpochs: () => runs().listOtherEpochs(),
  closeRuns: (graceMs: string) => runs().close(Number(graceMs)),
  /** Close twice, and answer whether that gave one promise, how often it shut the library down and how each ended. */
  closeTwice: async () => {
    let shutDowns = 0;
    const shutDown = DBOS.shutdown.bind(DBOS);
    DBOS.shutdown = options => {
      shutDowns += 1;
      return shutDown(options);
    };
    const first = runs().close(0);
    const second = runs().close(0);
    const settled = await Promise.allSettled([first, second]);
    return { same: first === second, shutDowns, closes: settled.map(({ status }) => status) };
  },
  /** Close while the library's shutdown fails before it lets go of anything. */
  closeFailing: async () => {
    const shutDown = DBOS.shutdown.bind(DBOS);
    DBOS.shutdown = () => Promise.reject(new Error("The library did not shut down"));
    await runs()
      .close(0)
      .finally(() => {
        DBOS.shutdown = shutDown;
      });
  },
  /** Whether asking for a result throws, or answers a promise that rejects, and with what. */
  resultRejection: (id: string) => {
    const asked = runs().result(id);
    return asked.then(
      () => undefined,
      (error: unknown) => `rejected: ${String(error)}`,
    );
  },
  record: (_: string, given: Parameters<typeof recordInLent>[0]) => recordInLent(given),
  begun: () => begun,
  events: () => events,
  latestEpoch: async () => (await DBOS.getLatestApplicationVersion()).versionName,
  greet,
  greetMany: (count: string) => Promise.all(Array.from({ length: Number(count) }, (_, index) => greet(String(index)))),
  workflows: async () => (await DBOS.listWorkflows({})).map(({ workflowID, status }) => [workflowID, status]),
  steps: async (id: string) => (await DBOS.listWorkflowSteps(id))?.map(step => step.name),
  /** The addresses the process tried to connect to, each once. */
  dialled: () => [...new Set(dialled)],
  /** Try to reach a port that refuses connections, over TLS. */
  dialOut: (port: string) => fetch(`https://127.0.0.1:${port}`).catch(() => undefined),
  listen: () => once(createServer().listen(0, "127.0.0.1"), "listening"),
  isListening: () => process.getActiveResourcesInfo().includes("TCPServerWrap"),
  /** Whether anything in the process waits for a time to come. */
  isTiming: () => process.getActiveResourcesInfo().includes("Timeout"),
  launch: () => worker?.launch(),
  shutdown: () => worker?.shutdown(),
  close: () => worker?.close?.(),
  /** Start a process like this one, have it open a worker, and answer its process ID. */
  openInChild: async (database: string) => {
    const child = fork(fileURLToPath(import.meta.url));
    child.send({ id: 0, command: "open", argument: database });
    const [answer] = (await once(child, "message")) as [{ error?: string }];
    if (answer.error !== undefined) {
      throw new Error(answer.error);
    }
    return child.pid;
  },
};

export type Command = keyof typeof commands;

/** Commands may overlap, so an answer says which request it is to. */
export interface Answer {
  id: number;
  result?: unknown;
  error?: string;
}

export interface Request {
  id: number;
  command: Command;
  argument: string;
  options?: object;
}

async function answer({ id, command, argument, options }: Request) {
  const run = commands[command] as (argument: string, options?: object) => unknown;
  try {
    process.send?.({ id, result: await run(argument, options) });
  } catch (error) {
    process.send?.({ id, error: String(error) });
  }
}

process.on("message", (request: Request) => void answer(request));
// Node would write what it compiled only at an exit of its own, and most tests kill this process.
process.once("message", () => {
  flushCompileCache();
});
// The channel closes however the parent ends. Its sessions would otherwise outlive the run.
process.on("disconnect", () => process.exit());
