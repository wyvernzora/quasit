import {
  emptySettings,
  type SavedConnection,
  type SavedServer,
  type SavedSettings,
  type SavedWorkflow,
} from "../../../src/saved/activate/settings/form.js";

import { id as objectId } from "./saving.js";

/** An enabled workflow that starts a task every morning. */
export const scheduledWorkflow = (
  id: string,
  taskId: string,
  given: Partial<Omit<SavedWorkflow, "id" | "taskId">> = {},
): SavedWorkflow => ({
  ...{ id, name: `workflow ${id}`, folder: null, enabled: true, taskId },
  producer: { kind: "schedule", cron: "0 8 * * *", timezone: "UTC" },
  ...{ input: {}, overlap: false },
  ...given,
});

type GivenConnection = Partial<Omit<SavedConnection, "id">>;

/** A connection without a credential whose tools may all be called. */
export const httpConnection = (id: string, given: GivenConnection = {}): SavedConnection => ({
  ...{ id: objectId(id), name: `http-${id}`, driver: "http", address: `https://${id}.example.test/` },
  ...{ auth: null, tools: "all" },
  ...given,
});

export const mcpConnection = (id: string, given: GivenConnection = {}) =>
  httpConnection(id, { name: `mcp-${id}`, driver: "mcp", ...given });

export const settingsOf = ({
  server,
  ...given
}: Partial<Omit<SavedSettings, "server">> & { readonly server?: Partial<SavedServer> }): SavedSettings => ({
  ...emptySettings,
  ...given,
  server: { ...emptySettings.server, ...server },
});
