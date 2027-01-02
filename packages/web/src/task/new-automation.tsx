import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { newAutomationHash } from "../routes/hashes.js";

interface Props {
  /** The task that the automation is to start, by its ID. */
  readonly taskId: string;
  readonly icon: "plus" | "now";
  readonly small?: boolean;
}

/** What opens a new automation starting the task. */
export const NewAutomation = ({ taskId, icon, small = false }: Props) => (
  <ConsoleButton look="now" small={small} asChild>
    <a href={newAutomationHash(taskId)}>
      <Icon name={icon} />
      New automation
    </a>
  </ConsoleButton>
);
