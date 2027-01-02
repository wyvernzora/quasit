import { acceptOperation } from "../../../src/saved/activate/command/accept.js";
import type { OperationIntent } from "../../../src/saved/activate/command/request.js";
import {
  emptySettings,
  type SavedConnection,
  type SavedProvider,
  type SavedServer,
  type SavedSettings,
  type SavedAutomation,
} from "../../../src/saved/activate/settings/form.js";
import { BodyReader } from "../../../src/saved/input/reader.js";
import { requestIdOf } from "../../../src/store/saved/receipts/request-id.js";

import { producer } from "./body-streams.js";
import { authority, id as objectId, requestWindow } from "./saving.js";

export interface SentOperation {
  readonly intent?: OperationIntent;
  /** As a client could send them. */
  readonly changes: readonly unknown[];
}

/** The text of a request by someone who saw the first activation. */
export const operationText = (sent: SentOperation & Readonly<Record<string, unknown>>) =>
  JSON.stringify({
    ...{ installationId: authority.installationId, restoreEpoch: "1", ownerGeneration: "0", liveId: "a1" },
    ...{ requestId: requestIdOf(requestWindow, "nonce-1"), intent: "configure" },
    ...sent,
  });

export const acceptText = (body: string, by = authority) =>
  acceptOperation(new BodyReader(), { signal: new AbortController().signal, stream: producer([body]).stream }, by);

/** An enabled automation that starts a task every morning. */
export const scheduledAutomation = (
  id: string,
  taskId: string,
  given: Partial<Omit<SavedAutomation, "id" | "taskId">> = {},
): SavedAutomation => ({
  ...{ id, name: `automation ${id}`, setId: null, enabled: true, taskId },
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

/** A provider with an address of its own. */
export const ownProvider = (id: string, given: Partial<Omit<SavedProvider, "id">> = {}): SavedProvider => ({
  ...{ id, address: `https://${id}.example.test/v1` },
  models: [{ id: "team/gpt-x", contextTokens: 128_000, outputTokens: 16_000, reasoning: false }],
  auth: { secret: `provider-${id}`, account: "billing" },
  ...given,
});

export const settingsOf = ({
  server,
  ...given
}: Partial<Omit<SavedSettings, "server">> & { readonly server?: Partial<SavedServer> }): SavedSettings => ({
  ...emptySettings,
  ...given,
  server: { ...emptySettings.server, ...server },
});
