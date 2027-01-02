import { expect, onTestFinished, vi } from "vitest";

import type { SaveRequest, SettingsChangeRequest } from "@quasit/api/internal";

import type { LiveSettings } from "../../src/saved/settings.js";

import { headsOf, refusal, savedApi, workspaceOf } from "./saved-api.js";

type LiveConnection = LiveSettings["connections"][number];
type LiveProvider = LiveSettings["providers"][number];
type LiveAutomation = LiveSettings["automations"][number];

export const connectionOf = (given: Partial<LiveConnection> = {}): LiveConnection => ({
  ...{ connectionId: "mail", name: "mail", driver: "mcp", address: "https://mail.invalid/mcp", tools: "all" },
  ...{ auth: { header: "Authorization", secret: "mail", account: "me" }, ...given },
});

/** A model provider of the operator's own, with one model. */
export const providerOf = (given: Partial<LiveProvider> = {}): LiveProvider => ({
  ...{ providerId: "own", address: "https://models.invalid/v1", auth: { secret: "provider-own", account: "team" } },
  models: [{ id: "team/gpt-x", contextTokens: 128_000, outputTokens: 16_000, reasoning: false }],
  ...given,
});

/** An automation in the set of this name, which has the same ID. */
export const automationOf = ({ set = "ops", ...given }: Partial<LiveAutomation> = {}): LiveAutomation => ({
  ...{ automationId: "w1", name: "nightly", set, setId: set, enabled: false, taskId: "report", input: {} },
  ...{ producer: { kind: "schedule", cron: "@daily", timezone: "UTC" }, overlap: true, ...given },
});

export const settingsOf = (given: Partial<LiveSettings> = {}): LiveSettings => ({
  ...{ heads: headsOf(), ownerGeneration: "1", requestWindow: "window", settingsId: "c1" },
  ...{ automations: [], connections: [], providers: [], builtins: [], secrets: [] },
  installation: { isUnread: false, unbuilt: [] },
  ...{ server: { limits: {}, captureConversation: false, maxSessions: null, failureTaskId: null }, ...given },
});

type Answers = Parameters<typeof savedApi>[0];

/** What a server answers of which only these tasks are published, by their IDs and names. */
export const publishedTasks = (names: Readonly<Record<string, string>>): Answers => ({
  "/v2/workspace/read": () => {
    const tasks = Object.entries(names).map(([taskId, name]) => ({ taskId, versionId: taskId, name, tools: [] }));
    return Response.json({ heads: headsOf(), snapshotId: "s1", tasks, cases: [], list: { tasks, cases: [] } });
  },
});

/**
 * A server whose settings a test changes as others do, and that answers a change by `answer` or as completed, and a
 * save as completed unless it is to be `refused`, with a page that has read them, until the test is over.
 */
export async function openedSettings(
  given: Partial<LiveSettings>,
  answer?: () => Response | Promise<Response>,
  others: Answers = {},
) {
  const server = {
    now: settingsOf(given),
    sent: [] as SettingsChangeRequest[],
    saves: [] as SaveRequest[],
    refused: false,
  };
  savedApi({
    "/v2/workspace": () => Response.json(workspaceOf(server.now.heads)),
    "/v2/settings": () => Response.json(server.now),
    "/v2/draft/saves": body => {
      server.saves.push(JSON.parse(body) as SaveRequest);
      return server.refused ? refusal(422, "malformed") : Response.json({ state: "completed", result: {} });
    },
    "/v2/settings/changes": async body => {
      const request = JSON.parse(body) as SettingsChangeRequest;
      server.sent.push(request);
      const { heads, ownerGeneration } = server.now;
      if (request.liveId !== heads.liveId || request.ownerGeneration !== ownerGeneration) {
        return refusal(409, "stale");
      }
      return (await answer?.()) ?? Response.json({ state: "completed", result: { created: ["new"] }, heads });
    },
    ...others,
  });
  vi.stubGlobal("document", { visibilityState: "visible" });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { settings } = await import("../../src/saved/settings.js");
  onTestFinished(settings.subscribe(() => undefined));
  await vi.waitFor(() => {
    expect(settings.snapshot().value).toBeDefined();
  });
  return server;
}

/** A page that could not read the workspace, and so neither its settings nor its tasks, until the test is over. */
export async function unreadWorkspace() {
  savedApi({ "/v2/workspace": () => refusal(503) });
  vi.stubGlobal("document", { visibilityState: "visible" });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { live } = await import("../../src/saved/members.js");
  const { settings } = await import("../../src/saved/settings.js");
  for (const store of [live, settings]) {
    onTestFinished(store.subscribe(() => undefined));
    await vi.waitFor(() => {
      expect(store.snapshot().error).toBeDefined();
    });
  }
}
