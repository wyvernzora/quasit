import type { Running } from "../deployment/server.js";

import type { Server } from "./host.js";

interface ServerParts extends Pick<Server, "engine" | "history" | "lost" | "close"> {
  readonly now: Running;
  readonly workflows: { count(): number };
  readonly health: { readonly port: number | undefined };
  readonly api: { readonly port: number | undefined };
}

export function serverView({ engine, now, workflows, history, health, api, lost, close }: ServerParts): Server {
  return {
    engine,
    get commit() {
      return now.commit;
    },
    get tasks() {
      return now.tasks;
    },
    get workflows() {
      return workflows.count();
    },
    history,
    healthPort: health.port,
    apiPort: api.port,
    lost,
    close,
  };
}
