import type { CheckAnswer, Diagnostic } from "./api.js";
import type { ReadState } from "./code-view.js";
import { Icon } from "./icon.js";
import { Reading } from "./read-failure.js";
import { taskHash } from "./route.js";
import { aboutManifest, diagnosticPlace, problemsHeading } from "./task-problems.js";
import type { TaskEntry } from "./tasks.js";
import { TextLink } from "./text-link.js";

interface Props {
  readonly task: TaskEntry & { readonly path: string };
  readonly check: ReadState<CheckAnswer>;
  /** What the check found under the task's directory. */
  readonly errors: readonly Diagnostic[];
}

/** One problem as the design's strip lists it: its icon, "Error", where it is and the server's message. */
function ProblemRow({ diagnostic, task }: { readonly diagnostic: Diagnostic; readonly task: Props["task"] }) {
  const words = (
    <>
      <strong>Error</strong>{" "}
      <span className="font-mono text-[12.5px]">{diagnosticPlace(diagnostic, task.name, task.path)}</span>{" "}
      {diagnostic.message}
    </>
  );
  return (
    <div className="flex min-h-[30px] flex-wrap items-center gap-2">
      <Icon name="failed" className="text-bad" />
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
 * The Problems strip under the code: what `POST /check` found under the task's directory, or that it is being read,
 * or why it could not be, with a button that checks again. A row about the manifest opens the Overview tab.
 */
export function ProblemsStrip({ task, check, errors }: Props) {
  return (
    <section
      aria-label="Problems"
      className="flex max-h-[132px] flex-none flex-col gap-0.5 overflow-auto border-t border-rule bg-muted px-3 pt-[7px] pb-2"
    >
      {check.data === undefined ? (
        <Reading what="The check" error={check.error} onRetry={check.reload} />
      ) : (
        <>
          <h3 className="text-[13px] font-bold text-ink-2">{problemsHeading(errors.length)}</h3>
          {errors.map((diagnostic, index) => (
            <ProblemRow key={index} diagnostic={diagnostic} task={task} />
          ))}
        </>
      )}
    </section>
  );
}
