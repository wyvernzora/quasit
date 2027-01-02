import type { LiveSettings, SettingsChangeResult } from "@quasit/api/internal";

import type { OperationResult } from "../../../saved/activate/outcome.js";
import type {
  SavedConnection,
  SavedProducer,
  SavedSettings,
  SavedAutomation,
} from "../../../saved/activate/settings/form.js";

type WireAutomation = LiveSettings["automations"][number];

const wireProducer = (producer: SavedProducer): WireAutomation["producer"] =>
  producer.kind === "schedule"
    ? { kind: producer.kind, cron: producer.cron, timezone: producer.timezone }
    : { kind: producer.kind, taskId: producer.taskId, everyMs: producer.everyMs, settings: producer.settings };

const wireAutomation = (
  { id, name, setId, enabled, taskId, producer, input, overlap }: SavedAutomation,
  sets: ReadonlySet<string>,
): WireAutomation => ({
  ...{ automationId: id, name, setId: setId !== null && sets.has(setId) ? setId : null, enabled, taskId },
  ...{ producer: wireProducer(producer), input, overlap },
});

const wireConnection = ({ id, name, driver, address, auth, tools }: SavedConnection) => ({
  ...{ connectionId: id, name, driver, address },
  auth: auth && { header: auth.header, secret: auth.secret, account: auth.account },
  tools: tools === "all" ? tools : [...tools],
});

type WireSettings = Pick<LiveSettings, "automations" | "connections" | "server">;

/** `sets` are the IDs of those that there are. */
export const wireSettings = (
  { automations, connections, server }: SavedSettings,
  sets: ReadonlySet<string>,
): WireSettings => {
  const { limits, captureConversation, maxSessions, failureTaskId } = server;
  return {
    automations: automations.map(one => wireAutomation(one, sets)),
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
