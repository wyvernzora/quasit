import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { onTestFinished } from "vitest";

import type { Admitted } from "./hosted.ts";
import type { HostRequest, Opening } from "./local-writes-host.ts";

const entry = fileURLToPath(new URL("./local-writes-host.ts", import.meta.url));

type Sent<Request> = Request extends unknown ? Omit<Request, "id"> : never;

/** A process with a host of its own whose runs change what the server stores. It is killed when the test finishes. */
export async function localWritesProcess(database: string, options: Opening = {}) {
  const child = fork(entry, { silent: true });
  const written: string[] = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk: Buffer) => written.push(String(chunk)));
  }
  const ended = once(child, "exit");
  const kill = async () => {
    child.kill("SIGKILL");
    await ended;
  };
  onTestFinished(kill);
  let asked = 0;
  const ask = (request: Sent<HostRequest>) => {
    const id = ++asked;
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    child.on("message", (answer: { id: number; result?: unknown; error?: string }) => {
      if (answer.id === id && answer.error !== undefined) {
        reject(new Error(answer.error));
      } else if (answer.id === id) {
        resolve(answer.result);
      }
    });
    void ended.then(() => {
      reject(new Error(`The process ended: ${written.join("")}`));
    });
    child.send({ id, ...request });
    return promise;
  };
  await ask({ command: "open", database, options });
  return {
    kill,
    start: ({ id, sealed }: Admitted) => ask({ command: "start", run: id, input: sealed }),
    result: (run: string) => ask({ command: "result", run }),
    cancel: (run: string) => ask({ command: "cancel", run }),
    close: (graceMs = 10_000) => ask({ command: "close", graceMs }),
    output: () => written.join(""),
  };
}
