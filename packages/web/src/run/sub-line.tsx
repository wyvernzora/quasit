import type { RunSummary } from "../api/client.js";
import { runHash } from "../routes/hashes.js";
import { formatDuration } from "../format/durations.js";
import { shortRun, startedByLine, startedText, versionOf } from "../runs/words.js";
import { shortName } from "../tasks/sets.js";
import { TextLink } from "../controls/text-link.js";

/** The run's sub-line: its task, who started it, when, how long it took and the version it ran. */
export function SubLine({ run }: { readonly run: RunSummary }) {
  const now = Date.now();
  const by = startedByLine(run);
  const version = versionOf(run);
  const took = run.endedAt ?? (run.status === "running" ? now : undefined);
  const parts = [
    startedText(run.startedAt, now),
    ...(took === undefined ? [] : ["took " + formatDuration(Math.max(0, took - run.startedAt))]),
    ...(version === undefined ? [] : ["draft" in version ? "a draft" : "commit " + version.commit]),
  ];
  return (
    <>
      <span title={run.task}>{shortName(run.task)}</span> · {by.text}
      {by.run !== undefined && (
        <TextLink href={runHash(by.run)} title={by.run}>
          {shortRun(by.run)}
        </TextLink>
      )}
      {parts.map(part => " · " + part).join("")}
    </>
  );
}
