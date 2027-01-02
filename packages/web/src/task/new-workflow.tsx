import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { newWorkflowHash } from "../routes/hashes.js";

interface Props {
  /** The task that the workflow is to start, by its ID. */
  readonly taskId: string;
  readonly icon: "plus" | "now";
  readonly small?: boolean;
}

/** What opens a new workflow starting the task. */
export const NewWorkflow = ({ taskId, icon, small = false }: Props) => (
  <ConsoleButton look="now" small={small} asChild>
    <a href={newWorkflowHash(taskId)}>
      <Icon name={icon} />
      New workflow
    </a>
  </ConsoleButton>
);
