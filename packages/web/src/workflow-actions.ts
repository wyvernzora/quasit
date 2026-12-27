import { ApiError, describe } from "./api.js";
import { runningOnce, runOnce, runOnceText } from "./run-once.js";
import { switchBody, type Workflow } from "./settings.js";
import { useSay } from "./toast.js";
import type { SettingsStore } from "./use-settings.js";

/** What a refusal of a settings write says, as the design phrases the server's refusals. */
export const refusedText = (message: string) => "The server refused this: " + message;

/** What a write that a changed document stopped says, once the document is read again. */
export const changedText = "The settings changed while this was open. Check the form and save again.";

/**
 * What the workflows screens do to a workflow at once, each saying in a toast what came of it: switch it on or off,
 * which writes the settings document with only its `enabled` changed, and run it once now, once at a time.
 */
export function useWorkflowActions(settings: SettingsStore) {
  const say = useSay();
  /** Switch a workflow, the toast ending with `applies`, the screen's words for a change that applies at once. */
  const toggle = (workflow: Workflow, applies: string) => {
    const { answer } = settings.state;
    if (answer === undefined || settings.state.busy !== undefined) return;
    const enabled = !workflow.enabled;
    void settings.write(switchBody(answer, workflow.id, enabled)).then(outcome => {
      if ("answer" in outcome) say(workflow.name + " is " + (enabled ? "on" : "off") + " now. " + applies);
      else if (outcome.error instanceof ApiError && outcome.error.status === 409)
        say("The settings changed elsewhere, so the switch was not applied. Check it and try again.", "info");
      else if (outcome.error instanceof ApiError && outcome.error.code === "invalid")
        say(refusedText(outcome.error.message), "info");
      else say(describe(outcome.error), "info");
    });
  };
  const run = (workflow: Workflow) => {
    if (runningOnce(workflow.id)) return;
    void runOnce(workflow).then(outcome => {
      say(runOnceText(outcome, workflow), "error" in outcome ? "info" : "now");
    });
  };
  return { toggle, run };
}
