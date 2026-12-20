import { readFile } from "node:fs/promises";

import { createEngine, inMemoryCatalog, RunError, type CellRevision, type CellRuntime } from "@quasit/core";
import { filesystemRunStore } from "@quasit/history";

const runtime: CellRuntime = {
  versions: [1],
  open: (_, { name }, invocation) =>
    Promise.resolve({
      run(input) {
        if (name === "root") return invocation.call("next", input);
        if (input.mode === "interrupt") process.exit(0);
        if (input.mode === "fail") throw new Error("private runtime error");
        return Promise.resolve(input);
      },
      dispose: () => Promise.resolve(),
    }),
  close: () => Promise.resolve(),
};

const cells = JSON.parse(await readFile("source.json", "utf8")) as CellRevision[];
const engine = createEngine({
  cells: inMemoryCatalog(cells),
  runtimes: { test: runtime },
  policy: () => true,
  history: { store: filesystemRunStore() },
});

await engine.invoke("root", { mode: "success", secret: "private input" });
await engine.invoke("root", { mode: "fail" }).catch((error: unknown) => {
  if (!(error instanceof RunError)) throw error;
});
// Exit inside the child, after both starts are persisted, without draining the supervisor.
await engine.invoke("root", { mode: "interrupt" });
throw new Error("Expected process interruption");
