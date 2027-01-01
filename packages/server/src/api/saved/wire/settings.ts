import type { LiveSettings, SettingsChangeResult } from "@quasit/api/internal";

import type { OperationResult } from "../../../saved/activate/outcome.js";
import type {
  SavedConnection,
  SavedProducer,
  SavedSettings,
  SavedWorkflow,
} from "../../../saved/activate/settings/form.js";

type WireWorkflow = LiveSettings["workflows"][number];

const wireProducer = (producer: SavedProducer): WireWorkflow["producer"] =>
  producer.kind === "schedule"
    ? { kind: producer.kind, cron: producer.cron, timezone: producer.timezone }
    : { kind: producer.kind, taskId: producer.taskId, everyMs: producer.everyMs, settings: producer.settings };

const wireWorkflow = ({
  id,
  name,
  folder,
  enabled,
  taskId,
  producer,
  input,
  overlap,
}: SavedWorkflow): WireWorkflow => ({
  ...{ workflowId: id, name, folder, enabled, taskId },
  ...{ producer: wireProducer(producer), input, overlap },
});

const wireConnection = ({ id, name, driver, address, auth, tools }: SavedConnection) => ({
  ...{ connectionId: id, name, driver, address },
  auth: auth && { header: auth.header, secret: auth.secret, account: auth.account },
  tools: tools === "all" ? tools : [...tools],
});

type WireSettings = Pick<LiveSettings, "workflows" | "connections" | "server">;

export const wireSettings = ({ workflows, connections, server }: SavedSettings): WireSettings => {
  const { limits, captureConversation, maxSessions, failureTaskId } = server;
  return {
    workflows: workflows.map(wireWorkflow),
    connections: connections.map(wireConnection),
    server: { limits, captureConversation, maxSessions, failureTaskId },
  };
};

/** Without the evidence that it was decided by. */
export const wireChange = (result: OperationResult): SettingsChangeResult => ({
  ...{ activationId: result.activationId, activationSeq: result.activation, settingsId: result.settingsId },
  ...{ rule: result.rule, activatedAt: result.activatedAt },
  ...{ created: [...result.created], blocked: [...result.blocked] },
});
