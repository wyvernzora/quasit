import type { CheckAnswer, Diagnostic } from "../../api/client.js";
import { Icon } from "../../controls/icon.js";
import { ReadFailure, Reading } from "../../controls/read-failure.js";
import { taskHash } from "../../routes/hashes.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { TextLink } from "../../controls/text-link.js";

import { aboutManifest, diagnosticPlace, elsewhereText, isNote, stripHeading, type TaskProblems } from "./problems.js";
import type { ReadState } from "./view.js";

interface Props {
  readonly task: TaskEntry & { readonly path: string };
  /**
   * The check, whether its answer is of exactly the text shown, whether it failed as the server takes no files, and
   * what could not be read when not the check.
   */
  readonly check: ReadState<CheckAnswer> & {
    readonly current: boolean;
    readonly off?: boolean;
    readonly what?: string;
  };
  /** What the check found that is the task's own, and how many errors lie elsewhere. */
  readonly found: TaskProblems;
}

/** One problem as the design's strip lists it: its icon, "Error" or "Note", where it is and the server's message. */
function ProblemRow({ diagnostic, task }: { readonly diagnostic: Diagnostic; readonly task: Props["task"] }) {
  const note = isNote(diagnostic);
  const words = (
    <>
      <strong>{note ? "Note" : "Error"}</strong>{" "}
      <span className="font-mono text-[12.5px]">{diagnosticPlace(diagnostic, task.name, task.path)}</span>{" "}
      {diagnostic.message}
    </>
  );
  return (
    <div className="flex min-h-[30px] flex-wrap items-center gap-2">
      <Icon name={note ? "broken" : "failed"} className={note ? "text-warn" : "text-bad"} />
      {aboutManifest(diagnostic, task.path) ? (
        <TextLink href={taskHash(task.name) + "/overview"} className="font-medium no-underline">
          {words}
        </TextLink>
      ) : (
        <span className="font-medium">{words}</span>
      )}
    </div>
  );
}

/**
 * The Problems strip under the code: what `POST /check` found that is the task's own, then a muted row for the errors
 * elsewhere in the workspace; or that it is being read, or why it could not be, with a button that checks again. Over
 * an answer for other text than is shown it says the check is being read, never a count. A row about the manifest
 * opens the Overview tab.
 */
export function ProblemsStrip({ task, check, found }: Props) {
  const heading = stripHeading(check.current, found);
  const failed =
    check.error === undefined ? undefined : check.off ? (
      <p role="alert" className="text-bad">
        {check.error}
      </p>
    ) : (
      <ReadFailure what={check.what ?? "The check"} error={check.error} onRetry={check.reload} />
    );
  return (
    <section
      aria-label="Problems"
      className="flex max-h-[132px] flex-none flex-col gap-0.5 overflow-auto border-t border-rule bg-muted px-3 pt-[7px] pb-2"
    >
      {check.data === undefined ? (
        (failed ?? <Reading what="The check" error={undefined} onRetry={check.reload} />)
      ) : (
        <>
          {heading === undefined ? (
            <Reading what="The check" error={undefined} onRetry={check.reload} />
          ) : (
            <h3 className="text-[13px] font-bold text-ink-2">{heading}</h3>
          )}
          {found.own.map((diagnostic, index) => (
            <ProblemRow key={index} diagnostic={diagnostic} task={task} />
          ))}
          {found.elsewhere > 0 && (
            <p className="flex min-h-[30px] items-center gap-2 text-muted-foreground">
              <Icon name="info" />
              {elsewhereText(found.elsewhere)}
            </p>
          )}
        </>
      )}
    </section>
  );
}
