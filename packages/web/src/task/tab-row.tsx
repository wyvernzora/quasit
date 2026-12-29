import { PageTab, PageTabs } from "../controls/page-tabs.js";

/** A tab's count in its grey pill, when there is one. */
function TabCount({ count }: { readonly count: number | undefined }) {
  return (
    count !== undefined && <span className="rounded-[9px] bg-hairline px-[7px] text-[12px] text-ink-2">{count}</span>
  );
}

/** The row of a task whose manifest could not be read: its files alone can be shown. */
export const codeTabAlone = (
  <PageTabs>
    <PageTab value="code">Code</PageTab>
  </PageTabs>
);

/** The row of a task's tabs, Runs and Workflows with their counts. */
export function taskTabs(runs: number | undefined, workflows: number | undefined) {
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
      <PageTab value="history">History</PageTab>
    </PageTabs>
  );
}
