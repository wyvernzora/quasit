import type { RunSummary } from "./api.js";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table.js";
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
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Status</TableHead>
          <TableHead>Run</TableHead>
          <TableHead>Started by</TableHead>
          <TableHead>Started</TableHead>
          <TableHead>Took</TableHead>
          {commit && <TableHead>Commit</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {runs.map(run => (
          <TableRow key={run.runId}>
            <TableCell>
              <RunStatus status={run.status} />
            </TableCell>
            <TableCell>
              <TextLink href={runHash(run.runId)} className="font-mono" aria-label={"Run " + run.runId}>
                {run.runId.slice(0, 8)}
              </TextLink>
            </TableCell>
            <TableCell>{startedByText(run)}</TableCell>
            <TableCell>{time(run.startedAt)}</TableCell>
            <TableCell>{run.status === "running" ? "Still running" : (took[run.runId] ?? "…")}</TableCell>
            {commit && <TableCell className="font-mono">{run.commit?.slice(0, 12)}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
