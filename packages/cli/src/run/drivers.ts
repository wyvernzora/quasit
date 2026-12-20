import { httpConnection, mcpConnection, type ConnectionDriver } from "@quasit/connections";
import type { TaskFormat } from "@quasit/core";
import { inferenceTask } from "@quasit/runtime";
import { typescriptTask } from "@quasit/sandbox";

/** The task drivers this host knows, by the name a manifest gives as `driver`. */
export const taskFormats: Readonly<Record<string, TaskFormat>> = {
  typescript: typescriptTask,
  inference: inferenceTask,
};

/** The connection drivers this host knows, by the name a `connections.yaml` entry gives as `driver`. */
export const connectionDrivers: Readonly<Record<string, ConnectionDriver>> = {
  http: httpConnection,
  mcp: mcpConnection,
};
