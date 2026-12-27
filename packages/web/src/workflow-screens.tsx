import type { Route } from "./route.js";
import type { SettingsStore } from "./use-settings.js";
import { WorkflowList } from "./workflow-list.js";

interface Props {
  /** Whether the screens are shown, which is when their runs refresh. */
  readonly active: boolean;
  readonly at: Route;
  readonly settings: SettingsStore;
}

/** The workflows: the list, which stays mounted under a workflow's page so that it keeps its place. */
export function WorkflowScreens({ active, at, settings }: Props) {
  return (
    <div hidden={at.id !== undefined}>
      <WorkflowList settings={settings} folder={at.folder} active={active && at.id === undefined} />
    </div>
  );
}
