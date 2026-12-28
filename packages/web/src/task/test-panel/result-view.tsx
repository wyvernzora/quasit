import { useRef, useState } from "react";

import type { RunAnswer } from "../../api/client.js";
import { flatCalls } from "../../trace/tree-rows.js";
import { Icon } from "../../controls/icon.js";
import { callTree } from "../../trace/call-tree.js";

import { TestCallBox } from "./call-box.js";
import { resultCaption, stoppedLine } from "./outcome.js";
import { callsTree } from "./result-tree.js";
import type { TestResult } from "./store.js";

/**
 * One test's outcome: the caption, why it stopped, its calls as a tree with each call's mode and its output in brief or
 * how it failed, and the selected call's input and output. The tree is one tab stop: Up, Down, Home and End move.
 */
export function TestResultView({
  test: { n, pinned, draft },
  answer,
}: {
  readonly test: TestResult;
  readonly answer: RunAnswer | undefined;
}) {
  const [picked, setPicked] = useState<string>();
  const elements = useRef<(HTMLButtonElement | null)[]>([]);
  if (!answer) {
    return <p className="text-muted-foreground">Reading the run…</p>;
  }
  const rows = flatCalls(callTree(answer.events, answer.run.status));
  const selectedIndex = Math.max(
    0,
    rows.findIndex(({ call }) => call.id === picked),
  );
  const call = rows[selectedIndex]?.call;
  const stopped = stoppedLine(answer);
  return (
    <>
      <span className="font-semibold">{resultCaption(n, answer, draft)}</span>
      {stopped !== undefined && (
        <span className="flex items-start gap-1.5 font-semibold text-bad">
          <Icon name="stopped" className="mt-0.5" />
          {stopped}
        </span>
      )}
      {callsTree({ rows, selectedIndex, elements, setPicked, pinned })}
      {call && <TestCallBox call={call} pinned={pinned} />}
    </>
  );
}
