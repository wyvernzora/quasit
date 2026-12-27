import type { RunSummary } from "./api.js";
import { TableHeader } from "./components/ui/table.js";
import { cn } from "./components/ui/utils.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "./data-table.js";
import { Icon } from "./icon.js";
import { runHash, taskHash } from "./route.js";
import { shortRun, startedBy, startedText, tookText, versionOf, type Words } from "./run-words.js";
import { RunStatus } from "./status-mark.js";
import { shortName } from "./task-sets.js";
import { TextLink } from "./text-link.js";

const columns = [
  ["Status", "w-[13%]"],
  ["Run", "w-[9%]"],
  ["Task", "w-[17%]"],
  ["Started by", "w-[23%]"],
  ["Started", "w-[15%]"],
  ["Took", "w-[9%]"],
  ["Version", "w-[14%]"],
] as const;

/** Words that lead somewhere as a link, or as plain text. */
export function WordsText({ words }: { readonly words: Words }) {
  return words.href === undefined ? words.text : <TextLink href={words.href}>{words.text}</TextLink>;
}

/** A run's version: its commit in the code face, the violet draft mark for a test run under an overlay, or a dash. */
export function VersionText({ run }: { readonly run: RunSummary }) {
  const version = versionOf(run);
  if (version === undefined) return "—";
  if ("draft" in version)
    return (
      <span className="inline-flex items-center gap-1.5 font-semibold text-draft-ink">
        <Icon name="draft" />
        Draft
      </span>
    );
  return <span className="font-mono text-[12.5px]">{version.commit}</span>;
}

/**
 * Runs as the console's design tables them, one row each: the status, the run and its task as links, who started it,
 * when, how long it took and the version it ran. A failed run's row is tinted.
 */
export function RunTable({ runs }: { readonly runs: readonly RunSummary[] }) {
  const now = Date.now();
  return (
    <DataTable>
      <TableHeader>
        <DataRow>
          {columns.map(([title, width]) => (
            <HeadCell key={title} className={width}>
              {title}
            </HeadCell>
          ))}
        </DataRow>
      </TableHeader>
      <DataBody>
        {runs.map(run => (
          <DataRow key={run.runId} className={cn(run.status === "failed" && "[&>td]:bg-row-bad")}>
            <Cell>
              <RunStatus status={run.status} />
            </Cell>
            <Cell>
              <TextLink href={runHash(run.runId)} title={run.runId}>
                {shortRun(run.runId)}
              </TextLink>
            </Cell>
            <Cell>
              <TextLink href={taskHash(run.task)} title={run.task}>
                {shortName(run.task)}
              </TextLink>
            </Cell>
            <Cell>
              <WordsText words={startedBy(run)} />
            </Cell>
            <Cell>{startedText(run.startedAt, now)}</Cell>
            <Cell>{tookText(run, now)}</Cell>
            <Cell>
              <VersionText run={run} />
            </Cell>
          </DataRow>
        ))}
      </DataBody>
    </DataTable>
  );
}
