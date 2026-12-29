import { PageTab, PageTabs } from "../controls/page-tabs.js";

/** A tab's count in its grey pill, when there is one. */
function TabCount({ count }: { readonly count: number | undefined }) {
  return (
    count !== undefined && <span className="rounded-[9px] bg-hairline px-[7px] text-[12px] text-ink-2">{count}</span>
  );
}

/** The row of a task that does not load: its files alone can be shown, or changed through the forms. */
export const unloadedTabs = (
  <PageTabs>
    <PageTab value="overview">Overview</PageTab>
    <PageTab value="code">Code</PageTab>
  </PageTabs>
);

/** How many saved cases, runs and workflows a task has, each none while it is not known. */
interface Counts {
  readonly cases: number | undefined;
  readonly runs: number | undefined;
  readonly workflows: number | undefined;
}

/** The row of a task's tabs, Test, Runs and Workflows with their counts. */
export function taskTabs({ cases, runs, workflows }: Counts) {
  return (
    <PageTabs>
      <PageTab value="overview">Overview</PageTab>
      <PageTab value="code">Code</PageTab>
      <PageTab value="test" className="gap-1.5">
        Test
        <TabCount count={cases} />
      </PageTab>
      <PageTab value="runs" className="gap-1.5">
        Runs
        <TabCount count={runs} />
      </PageTab>
      <PageTab value="workflows" className="gap-1.5">
        Workflows
        <TabCount count={workflows} />
      </PageTab>
      <PageTab value="history">History</PageTab>
    </PageTabs>
  );
}
