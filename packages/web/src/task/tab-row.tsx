import { PageTab, PageTabs } from "../controls/page-tabs.js";

/** A tab's count in its grey pill, when there is one. */
function TabCount({ count }: { readonly count: number | undefined }) {
  return (
    count !== undefined && <span className="rounded-[9px] bg-hairline px-[7px] text-[12px] text-ink-2">{count}</span>
  );
}

/** How many runs and workflows a task has, each none while it is not known. */
interface Counts {
  readonly runs: number | undefined;
  readonly workflows: number | undefined;
}

/** The row of a task's tabs, Runs and Workflows with their counts. */
export function taskTabs({ runs, workflows }: Counts) {
  return (
    <PageTabs>
      <PageTab value="overview">Overview</PageTab>
      <PageTab value="code">Code</PageTab>
      <PageTab value="runs" className="gap-1.5">
        Runs
        <TabCount count={runs} />
      </PageTab>
      <PageTab value="workflows" className="gap-1.5">
        Workflows
        <TabCount count={workflows} />
      </PageTab>
    </PageTabs>
  );
}
