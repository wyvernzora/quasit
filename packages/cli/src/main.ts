#!/usr/bin/env node
import { RunError, runReader } from "@quasit/core";
import { filesystemRunStore } from "@quasit/history";

import { scenarios, ticketFixture } from "./demo/ticket-fixture.js";
import { runsCommand } from "./runs-command.js";

async function main(args: string[]) {
  const workspace = process.cwd();
  const store = filesystemRunStore(workspace);
  if (args[0] === "runs")
    return runsCommand(
      args,
      runReader(store, () => true),
    );

  const id = scenarios.find(name => name === args[1]);
  const captureConversation = args.length === 3 && args[2] === "--chat";
  if (args[0] !== "demo" || (args.length !== 2 && !captureConversation) || !id) {
    console.error(
      `Usage: quasit demo <${scenarios.join("|")}> [--chat]\n       quasit runs <list|show|inspect|chat> ...`,
    );
    return 2;
  }

  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
  };
  process.on("SIGINT", cancel);
  try {
    const { ticketEngine } = await import("./demo/ticket-engine.js");
    const engine = await ticketEngine(workspace, store, ticketFixture(id).tools, { captureConversation });
    try {
      const result = await engine.invoke("support/route-ticket", { id }, { signal: controller.signal });
      console.log(JSON.stringify(result));
      return 0;
    } finally {
      await engine.close();
    }
  } finally {
    process.off("SIGINT", cancel);
  }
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
