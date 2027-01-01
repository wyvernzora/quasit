import type { Reach, RunConnections } from "../../../dist/durable/discovery/reach.js";

import { readyConnections } from "./ready-connections.ts";
import { contentHost, soon } from "./sending.ts";

/** How a run reaches these connections, over a database that finds nothing amiss unless the test gives another. */
export const reachOver = (holder: Pick<RunConnections["holder"], "acquire">, host = contentHost): Reach => ({
  connections: readyConnections(holder),
  host,
  owner: () => ({ kind: "run", id: "one", claim: "7" }),
  leases: () => [],
  reading: soon,
});
