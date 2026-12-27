import type { RunSummary } from "./api.js";
import { TableHeader } from "./components/ui/table.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "./data-table.js";
import { runHash } from "./route.js";
import { showsCommit, startedByText } from "./run-rows.js";
import { RunStatus } from "./status-mark.js";
import { TextLink } from "./text-link.js";
import { useTook } from "./use-took.js";

const time = (at: number) => new Date(at).toLocaleString();

/**
 * Runs as a full-width table, one row each: the status as an icon and a word, the run as a link to it, who started it,
 * when, how long it took, and its commit when the list names one.
 */
export function RunTable({ runs }: { readonly runs: readonly RunSummary[] }) {
  const took = useTook(runs);
  const commit = showsCommit(runs);
  return (
    <DataTable>
      <TableHeader>
        <DataRow>
          <HeadCell>Status</HeadCell>
          <HeadCell>Run</HeadCell>
          <HeadCell>Started by</HeadCell>
          <HeadCell>Started</HeadCell>
          <HeadCell>Took</HeadCell>
          {commit && <HeadCell>Commit</HeadCell>}
        </DataRow>
      </TableHeader>
      <DataBody>
        {runs.map(run => (
          <DataRow key={run.runId}>
            <Cell>
              <RunStatus status={run.status} />
            </Cell>
            <Cell>
              <TextLink href={runHash(run.runId)} className="font-mono text-[12.5px]" aria-label={"Run " + run.runId}>
                {run.runId.slice(0, 8)}
              </TextLink>
            </Cell>
            <Cell>{startedByText(run)}</Cell>
            <Cell>{time(run.startedAt)}</Cell>
            <Cell>{run.status === "running" ? "Still running" : (took[run.runId] ?? "…")}</Cell>
            {commit && <Cell className="font-mono text-[12.5px]">{run.commit?.slice(0, 12)}</Cell>}
          </DataRow>
        ))}
      </DataBody>
    </DataTable>
  );
}
