import { subscribe } from "node:diagnostics_channel";

import { TaskPreparer } from "../../../dist/saved/prepare/worker/preparer.js";

import { stored } from "./stored-task.ts";

// A server that prepares the scripted sources it is given, one after the other, and says what comes of each. It tells
// too which processes it starts, and when one of them says that it has begun.
subscribe("child_process", message => {
  // It has its number only once it was started.
  setImmediate(() => {
    console.log("process " + String((message as { process: { pid?: number } }).process.pid));
  });
});
process.on("SIGUSR2", () => {
  console.log("begun");
});

const node = process.execPath;
const tasks = new TaskPreparer({ entry: new URL("./preparing-process.ts", import.meta.url), limits: { memoryMb: 32 } });
for (const source of process.argv.slice(2)) {
  // What follows the word is started in place of Node.
  process.execPath = source.startsWith("start ") ? source.slice(6) : node;
  const outcome = await tasks.prepare(stored({ source }));
  console.log(outcome.state === "unavailable" ? outcome.reason : outcome.state);
}
await tasks.close();
