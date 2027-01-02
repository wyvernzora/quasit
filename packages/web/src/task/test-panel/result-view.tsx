import { useRef, useState } from "react";

import type { ToldRun } from "@quasit/api/internal";

import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { TextLink } from "../../controls/text-link.js";
import { runHash } from "../../routes/hashes.js";
import { StopNotes, StopRun } from "../../run/header.js";
import { gapTexts, Standing } from "../../run/notices.js";
import { shortRun } from "../../runs/words.js";
import type { Call } from "../../trace/call-tree.js";
import { callsOf } from "../../trace/saved-calls.js";
import { flatCalls } from "../../trace/tree-rows.js";

import { TestCallBox } from "./call-box.js";
import { resultCaption, stoppedLine } from "./outcome.js";
import { callsTree } from "./result-tree.js";
import type { TestResult } from "./store.js";

interface Props {
  readonly test: TestResult;
  readonly answer: ToldRun | undefined;
  /** The version of the task that the draft has now. */
  readonly versionId: string | undefined;
}

/** The run as one that is no test, since the panel says of all that it lists that they are. */
function withoutTest(run: ToldRun["run"]) {
  const other = { ...run };
  delete other.test;
  return other;
}

/** One test's outcome: what it ran, how it stands or why it stopped, the button that stops it, and its calls. */
export function TestResultView({ test, answer, versionId }: Props) {
  if (!answer) {
    return <p className="text-muted-foreground">Reading the run…</p>;
  }
  const { run, tree } = answer;
  const calls = callsOf(tree);
  const stopped = stoppedLine(answer);
  return (
    <>
      <span className="font-semibold">{resultCaption(test, run.status, versionId)}</span>
      <div className="flex flex-wrap items-center gap-2.5 empty:hidden">
        <TextLink href={runHash(run.runId)}>Open run {shortRun(run.runId)}</TextLink>
        <StopRun run={run} />
      </div>
      <StopNotes run={run} />
      {stopped !== undefined && (
        <span className="flex items-start gap-1.5 font-semibold text-bad">
          <Icon name="stopped" className="mt-0.5" />
          {stopped}
        </span>
      )}
      <Standing told={{ ...answer, run: withoutTest(run) }} />
      <ResultCalls calls={calls} />
      {gapTexts(answer).map(text => (
        <Help key={text}>{text}</Help>
      ))}
    </>
  );
}

/**
 * A test's calls as a tree, each with its output in brief or how it failed, and the selected call's input and output.
 * The tree is one tab stop: Up, Down, Home and End move.
 */
function ResultCalls({ calls }: { readonly calls: readonly Call[] }) {
  const [picked, setPicked] = useState<string>();
  const elements = useRef<(HTMLButtonElement | null)[]>([]);
  const rows = flatCalls(calls);
  const found = rows.findIndex(({ call }) => call.id === picked);
  const selectedIndex = Math.max(0, found);
  const call = rows[selectedIndex]?.call;
  return (
    call && (
      <>
        {callsTree({ rows, selectedIndex, elements, setPicked })}
        <TestCallBox call={call} />
      </>
    )
  );
}
