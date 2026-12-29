import { fork } from "node:child_process";
import { subscribe } from "node:diagnostics_channel";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { DBOS } from "@dbos-inc/dbos-sdk";

import { asAdmin } from "../../../../store-postgres/test/admin.ts";

import { greeting } from "./greeting.ts";
import { type DurableWorker, openDurableWorker } from "./worker.ts";

/** The other end of `child.ts`: a process with a durable worker of its own, which does what its parent sends. */
let worker: DurableWorker | undefined;
let sockets = 0;
subscribe("net.client.socket", () => {
  sockets += 1;
});

const launchFailure = new Error("The SDK did not launch");

const greet = async (id: string) => (await DBOS.startWorkflow(greeting, { workflowID: id })(id)).getResult();

const commands = {
  open: async (database: string) => {
    worker = await openDurableWorker(database);
  },
  openFailing: (database: string) => openDurableWorker(database, () => Promise.reject(launchFailure)),
  /** The drop that follows this failure fails too: the database is gone. */
  openFailingWithoutDatabase: (database: string) =>
    openDurableWorker(database, async () => {
      await asAdmin(`DROP DATABASE ${database} WITH (FORCE)`);
      throw launchFailure;
    }),
  greet,
  greetMany: (count: string) => Promise.all(Array.from({ length: Number(count) }, (_, index) => greet(String(index)))),
  workflows: async () => (await DBOS.listWorkflows({})).map(({ workflowID, status }) => [workflowID, status]),
  steps: async (id: string) => (await DBOS.listWorkflowSteps(id))?.map(step => step.name),
  sockets: () => sockets,
  launch: () => worker?.launch(),
  shutdown: () => worker?.shutdown(),
  close: () => worker?.close(),
  /** Start a process like this one, have it open a worker, and answer its process ID. */
  openInChild: async (database: string) => {
    const child = fork(fileURLToPath(import.meta.url));
    child.send({ command: "open", argument: database });
    const [answer] = (await once(child, "message")) as [{ error?: string }];
    if (answer.error !== undefined) {
      throw new Error(answer.error);
    }
    return child.pid;
  },
};

export type Command = keyof typeof commands;

async function answer({ command, argument }: { command: Command; argument: string }) {
  try {
    process.send?.({ result: await commands[command](argument) });
  } catch (error) {
    process.send?.({ error: String(error) });
  }
}

process.on("message", (message: { command: Command; argument: string }) => void answer(message));
// The channel closes however the parent ends. Its sessions would otherwise outlive the run.
process.on("disconnect", () => process.exit());
