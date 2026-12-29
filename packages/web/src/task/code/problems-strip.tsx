import type { Diagnostic } from "../../api/check.js";
import { Icon } from "../../controls/icon.js";
import { ReadFailure, Reading } from "../../controls/read-failure.js";
import { codeHash } from "../../routes/hashes.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { TextLink } from "../../controls/text-link.js";

import {
  diagnosticPlace,
  elsewhereText,
  type FilePlace,
  isNote,
  problemPlace,
  stripHeading,
  type TaskProblems,
} from "./problems.js";
import type { CheckRead } from "./view.js";

interface Props {
  readonly task: TaskEntry & { readonly path: string };
  readonly check: CheckRead;
  /** What the check found that is the task's own, and how many errors lie elsewhere. */
  readonly found: TaskProblems;
  /** How the address names one of the task's files. */
  readonly addressOf: (name: string) => string | undefined;
  /** Shows a place of the file the address is about to name, or names already. */
  readonly onGo: (place: FilePlace) => void;
}

interface RowProps extends Pick<Props, "task" | "addressOf" | "onGo"> {
  readonly diagnostic: Diagnostic;
}

/**
 * One problem as the design's strip lists it: its icon, "Error" or "Note", where it is and the server's message, as a
 * link to its file.
 */
function ProblemRow({ diagnostic, task, addressOf, onGo }: RowProps) {
  const note = isNote(diagnostic);
  const place = problemPlace(diagnostic, task.path);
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
      <TextLink
        href={codeHash(task.name, addressOf(place.name))}
        className="font-medium no-underline"
        onClick={() => {
          onGo(place);
        }}
      >
        {words}
      </TextLink>
    </div>
  );
}

/**
 * The Problems strip under the code: what `POST /check` found that is the task's own, then a muted row for the errors
 * elsewhere in the workspace; or that it is being read, or why it could not be, with a button that checks again. Over
 * an answer for other text than is shown it says the check is being read, never a count. A row opens the
 * file it names at its line.
 */
export function ProblemsStrip({ task, check, found, addressOf, onGo }: Props) {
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
            <ProblemRow key={index} {...{ diagnostic, task, addressOf, onGo }} />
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
