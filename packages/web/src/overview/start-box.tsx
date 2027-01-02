import { taskHash } from "../routes/hashes.js";
import { live } from "../saved/members.js";

import { type Start, starterText } from "./bindings.js";
import { Box } from "./box.js";

/**
 * One box of what starts a task: an automation that starts or polls it, the failure settings, or a task that calls it.
 */
export function StartBox({ start }: { readonly start: Start }) {
  const tasks = live.useSnapshot().value?.tasks;
  if ("caller" in start) {
    return <Box icon="task" title={start.caller.name} sub="Calls it" href={taskHash(start.caller.taskId)} />;
  }
  if ("told" in start) {
    return <Box icon="bell" title="Server settings" sub="Told about failures" />;
  }
  const automation = "automation" in start ? start.automation : start.poller;
  return (
    <Box
      icon="clock"
      title={automation.name}
      sub={("poller" in start ? "Polls it: " : "") + starterText(automation, tasks)}
      href="#automations"
    />
  );
}
