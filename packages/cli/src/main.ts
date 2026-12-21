#!/usr/bin/env node
import { RunError, runReader } from "@quasit/core";
import { filesystemRunStore } from "@quasit/history";

import { scenarios, ticketFixture } from "./demo/ticket-fixture.js";
import { runsCommand } from "./runs-command.js";

/** Ctrl+C requests cancellation. The command drains active work before returning. */
async function cancellable(work: (signal: AbortSignal) => Promise<number>) {
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
  };
  process.on("SIGINT", cancel);
  try {
    return await work(controller.signal);
  } finally {
    process.off("SIGINT", cancel);
  }
}

async function main(args: string[]) {
  const workspace = process.cwd();
  const store = filesystemRunStore(workspace);
  if (args[0] === "runs")
    return runsCommand(
      args,
      runReader(store, () => true),
    );

  if (args[0] === "run") {
    const [{ runCommand }, { createInferenceDriver }] = await Promise.all([
      import("./run/run-command.js"),
      import("@quasit/driver-inference"),
    ]);
    const authPath = process.env.QUASIT_AUTH_PATH;
    const inference = (models: readonly string[]) => createInferenceDriver({ models, ...(authPath && { authPath }) });
    return cancellable(signal =>
      runCommand(args, { workspace, env: process.env, stdin: process.stdin, signal, inference }),
    );
  }

  if (args[0] === "serve") {
    const [{ serveCommand }, { createInferenceDriver }] = await Promise.all([
      import("@quasit/server"),
      import("@quasit/driver-inference"),
    ]);
    const authPath = process.env.QUASIT_AUTH_PATH;
    // A reader that goes away fails later writes. The command drops those lines and keeps draining.
    process.stdout.on("error", () => undefined);
    return serveCommand(args, {
      env: process.env,
      signals: process,
      inference: options => createInferenceDriver({ ...options, ...(authPath && { authPath }) }),
    });
  }

  const id = scenarios.find(name => name === args[1]);
  const captureConversation = args.length === 3 && args[2] === "--chat";
  if (args[0] !== "demo" || (args.length !== 2 && !captureConversation) || !id) {
    console.error(
      `Usage: quasit demo <${scenarios.join("|")}> [--chat]\n       quasit run <task> [<json> | -] [--chat]\n       quasit runs <list|show|inspect|chat> ...\n       quasit serve --workspace <path> [--state <path>] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]`,
    );
    return 2;
  }

  return cancellable(async signal => {
    const { ticketEngine } = await import("./demo/ticket-engine.js");
    const engine = await ticketEngine(workspace, store, ticketFixture(id).tools, { captureConversation });
    try {
      const result = await engine.invoke("support/route-ticket", { id }, { signal });
      console.log(JSON.stringify(result));
      return 0;
    } finally {
      await engine.close();
    }
  });
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (error instanceof RunError) {
    const { code, runId, historyIncomplete } = error;
    console.error(JSON.stringify({ code, runId, historyIncomplete }));
  } else console.error("Demo unavailable");
  process.exitCode = 1;
}
