import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { newWorkflowHash } from "../routes/hashes.js";

interface Props {
  /** The full name of the task that the workflow is to start. */
  readonly task: string;
  readonly icon: "plus" | "now";
  readonly small?: boolean;
}

/** A button that opens a new workflow starting the task. */
export const NewWorkflow = ({ task, icon, small = false }: Props) => (
  <ConsoleButton
    look="now"
    small={small}
    onClick={() => {
      location.hash = newWorkflowHash(undefined, task);
    }}
  >
    <Icon name={icon} />
    New workflow
  </ConsoleButton>
);
