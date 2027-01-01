import type { Route } from "../routes/hashes.js";
import { RunPage } from "../run/page.js";
import type { Workflow } from "../settings/document.js";

import { RunsList } from "./list.js";

interface Props {
  /** Whether the view is shown, which is when its list refreshes. */
  readonly active: boolean;
  readonly at: Route;
  /** Not used: the list reads the live settings itself. */
  readonly workflows: readonly Workflow[];
}

/**
 * The runs: the list, which stays mounted under a run's page so that it keeps its filters, and the page of
 * the run the address names.
 */
export function RunsView({ active, at }: Props) {
  const { runId, invocationId } = at;
  return (
    <>
      <div hidden={runId !== undefined}>
        <RunsList active={active && runId === undefined} workflow={at.workflow} status={at.status} />
      </div>
      {runId !== undefined && <RunPage key={runId} runId={runId} invocationId={invocationId} />}
    </>
  );
}
