import { taskHash } from "../routes/hashes.js";
import { shortName } from "../tasks/sets.js";

import { type Start, starterText } from "./bindings.js";
import { Box } from "./box.js";

/** One box of what starts a task: a workflow that starts or polls it, the failure settings, or a task that calls it. */
export function StartBox({ start }: { readonly start: Start }) {
  if ("caller" in start) {
    return (
      <Box
        icon="task"
        title={shortName(start.caller)}
        hint={start.caller}
        sub="Calls it"
        href={taskHash(start.caller)}
      />
    );
  }
  if ("told" in start) {
    return <Box icon="bell" title="Server settings" sub="Told about failures" />;
  }
  const starter = "workflow" in start ? start.workflow : start.poller;
  return (
    <Box
      icon="clock"
      title={starter.workflow.name}
      sub={("poller" in start ? "Polls it: " : "") + starterText(starter)}
      href="#workflows"
      warns={starter.status === "broken"}
    />
  );
}
