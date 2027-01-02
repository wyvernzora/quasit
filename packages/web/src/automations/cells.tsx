import { Fragment } from "react";

import { statusLook } from "../runs/status.js";
import { RunStatus } from "../runs/status-mark.js";

import type { NewestRun } from "./live/newest.js";
import { lastRunText, type TriggerWords } from "./words.js";

/** A text that can go on in the next line after each slash in it, as a name of a task or of a time zone can have one. */
export const BreakingText = ({ children }: { readonly children: string }) =>
  children.split("/").map((part, index) => (
    <Fragment key={index}>
      {index > 0 && (
        <>
          /<wbr />
        </>
      )}
      {part}
    </Fragment>
  ));

/** A trigger in words, a schedule's expression in the code face. */
export function TriggerText({ words }: { readonly words: TriggerWords }) {
  if ("text" in words) {
    return <BreakingText>{words.text}</BreakingText>;
  }
  return (
    <>
      <code className="font-mono text-[12.5px]">{words.cron}</code>, <BreakingText>{words.zone}</BreakingText>
    </>
  );
}

/**
 * An automation's newest run: its status, in words for a screen reader alone, with when it started, the time alone for a run of today, "Not yet" before its
 * first, a dash until it is read.
 */
export function LastRun({ run, now }: { readonly run: NewestRun | undefined; readonly now: number }) {
  if (run === undefined) {
    return "—";
  }
  if (run === null) {
    return <RunStatus status="notrun" text="Not yet" />;
  }
  return (
    <>
      <span className="sr-only">{statusLook(run.status).word}, </span>
      <RunStatus status={run.status} text={lastRunText(run.startedAt, now)} />
    </>
  );
}
