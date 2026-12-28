import type { Route } from "../routes/hashes.js";
import { RunPage } from "../run/page.js";
import type { Workflow } from "../settings/document.js";

import { RunsList } from "./list.js";

interface Props {
  /** Whether the view is shown, which is when its list refreshes. */
  readonly active: boolean;
  readonly at: Route;
  /** The workflows of the settings document, for the list's Workflow filter. */
  readonly workflows: readonly Workflow[];
}

/**
 * The runs: the list, which stays mounted under a run's page so that it keeps its filters and period, and the page of
 * the run the address names.
 */
export function RunsView({ active, at, workflows }: Props) {
  const { runId, invocationId } = at;
  return (
    <>
      <div hidden={runId !== undefined}>
        <RunsList
          active={active && runId === undefined}
          workflow={at.workflow}
          status={at.status}
          workflows={workflows}
        />
      </div>
      {runId !== undefined && <RunPage key={runId} runId={runId} invocationId={invocationId} />}
    </>
  );
}
