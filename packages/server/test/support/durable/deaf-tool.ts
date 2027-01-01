import type { HostTool } from "@quasit/core";

import { toolOf } from "./graph.ts";

/** A tool whose calls end when the test says, whatever their signal does, and the calls that heard theirs abort. */
export function deafTool(name = "desk/first") {
  const waiting: PromiseWithResolvers<undefined>[] = [];
  const aborted: string[] = [];
  const execute: HostTool["execute"] = async (_, signal) => {
    signal.addEventListener("abort", () => {
      aborted.push(name);
    });
    const gate = Promise.withResolvers<undefined>();
    waiting.push(gate);
    await gate.promise;
    return { from: name };
  };
  return { tool: toolOf(name, { execute }), waiting, aborted };
}
