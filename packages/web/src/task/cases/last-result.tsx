import type { ReactNode } from "react";

import { type CaseTest, resultWords } from "../../cases/verdict.js";
import { TextLink } from "../../controls/text-link.js";
import { runHash } from "../../routes/hashes.js";
import { RunStatus } from "../../runs/status-mark.js";
import { shortRun } from "../../runs/words.js";
import type { Members } from "../../saved/members.js";

interface Props {
  readonly test: CaseTest | undefined;
  /** What the result has to be of to be told as that of the case. */
  readonly now: Members | undefined;
}

/** The last result of a case, as the server told it, and the run that it is of. */
export function LastResult({ test, now }: Props) {
  const { status, text, detail } = resultWords(test, now);
  const runId = test && "runId" in test ? test.runId : undefined;
  return (
    <>
      <RunStatus status={status} text={text} />
      <SubLine>{detail}</SubLine>
      {runId !== undefined && (
        <TextLink href={runHash(runId)} className="block w-fit text-[12.5px]">
          Open run {shortRun(runId)}
        </TextLink>
      )}
    </>
  );
}

/** The small line under what it belongs to, if there is something in it. */
export const SubLine = ({ children }: { readonly children: ReactNode }) => (
  <span className="block text-[12.5px] text-muted-foreground [overflow-wrap:anywhere] empty:hidden">{children}</span>
);
