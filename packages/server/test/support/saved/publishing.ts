import { expect, vi } from "vitest";

import { gateIds } from "../../../src/saved/activate/decide/gates.js";
import type { LiveInstallation } from "../../../src/saved/install/live.js";
import type { GatedPublishing } from "../../../src/saved/publish/gated.js";
import type { PublicationOutcome } from "../../../src/saved/publish/select.js";
import type { decisions } from "../durable/decisions.js";
import { createTask } from "../durable/saves.js";

import { installOn, isReady } from "./installed.js";
import { completed, madeBy, mail, operationsOn, token } from "./operations.js";
import { runner } from "./preparations.js";
import { reviewWorkspace } from "./reviewing.js";

/** Switched off, so nothing has to be checked to make it, but it has a gate and counters like any other. */
export const automationOf = (taskId: string, name: string) => ({
  ...{ op: "setAutomation", name, enabled: false, taskId },
  producer: { kind: "schedule", cron: "0 8 * * *" },
});

/** What became live. Any other outcome fails the test. */
export function published(outcome: PublicationOutcome) {
  if (outcome.state !== "completed") {
    throw new Error("Nothing became live: " + JSON.stringify(outcome, ["state", "reason"]));
  }
  return outcome;
}

/**
 * An installation with two live tasks, an automation of each and a connection with its secret, all open. Its code
 * becomes live through the gates of the installation.
 */
export async function publishingWorkspace(url: string, opening: Pick<ReturnType<typeof decisions>, "openStores">) {
  const reviewed = await reviewWorkspace(url, opening);
  const workspace = { ...reviewed, ...operationsOn(reviewed) };
  const { coordinator, edit, setContext, rowsOf } = workspace;

  /** Save these edits and prepare the tasks of the draft. */
  const saved = async (...edits: readonly unknown[]) => {
    const result = await edit(...edits);
    await coordinator(runner().prepare).prepare({ snapshotId: result.draftId, tasks: "all" });
    return result;
  };
  /** Have reviews go by the settings that are live now. */
  const followSettings = async () => {
    const [settings] = await rowsOf(`SELECT settings.id, settings.digest FROM quasit_settings_version AS settings
      JOIN quasit_activation AS live ON live.settings_id = settings.id
      JOIN quasit_workspace AS head ON head.live_activation = live.id`);
    setContext({ settings: settings as ReturnType<typeof workspace.context>["settings"] });
  };
  const change: typeof workspace.change = async (...given) => {
    const outcome = await workspace.change(...given);
    await followSettings();
    return outcome;
  };

  const { tasks } = await saved(createTask("edited"), createTask("other"));
  const [editedId = "", otherId = ""] = tasks.map(({ taskId }) => taskId);
  await workspace.publish();
  const made = completed(
    await change([mail, token, automationOf(editedId, "of edited"), automationOf(otherId, "of other")]),
  );
  const [mailId = "", , movedId = "", stillId = ""] = madeBy(made.result);
  const gate = gateIds.automation(movedId);
  const others = [gateIds.automation(stillId), gateIds.connection(mailId), gateIds.server];
  const installation = await installOn(workspace.operating);

  const publishing: GatedPublishing = { ...workspace.reviewing, gates: installation.gates };

  const readyIn = (one: LiveInstallation = installation) => [gate, ...others].filter(id => isReady(one, id));

  return {
    ...workspace,
    saved,
    change,
    editedId,
    otherId,
    movedId,
    /** The gate of the automation whose task is edited, and those of all that it does not concern. */
    gate,
    others,
    installation,
    publishing,
    operatingLive: { ...workspace.operating, gates: installation.gates },
    readyIn,
    /** Resolves once all is open, since a publication does not wait for that. */
    allOpen: () =>
      vi.waitFor(() => {
        expect(readyIn()).toEqual([gate, ...others]);
      }, 10_000),
    /** Edit the first task and finish a review of it. Answers what was reviewed. */
    reviewEdit: async (source = "export default () => 2;\n") => {
      await saved({ op: "editTask", taskId: editedId, source });
      return (await workspace.finished()).review;
    },
  };
}

export type PublishingWorkspace = Awaited<ReturnType<typeof publishingWorkspace>>;
