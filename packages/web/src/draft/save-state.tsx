import { ConsoleButton } from "../controls/button.js";
import { linkedNow } from "../tasks/linked.js";
import { targetName } from "../tasks/saved.js";
import { FieldVersions } from "../task/fields/versions.js";

import { type Edits, inConflict } from "./edits/state.js";
import { NotKnown } from "./not-known.js";
import { saveCommandOf, type Session } from "./session.js";
import { typedKeys } from "./task-edits.js";
import { changedKeys, fieldLabels, type TaskValues, toolJson } from "./task-values.js";

const shownText = (values: TaskValues, key: keyof TaskValues) =>
  key === "tools"
    ? values.tools.map(tool => toolJson(tool, targetName(tool.target, linkedNow()))).join("\n")
    : values[key];

/**
 * Why what was typed into a task is not saved, over its tabs: a refusal, a save nobody knows of, a conflict, or that the
 * task was deleted.
 */
export function SaveState({ session }: { readonly session: Session }) {
  const { edits, isGone, refusal } = session.useSnapshot();
  if (isGone) {
    return <Gone session={session} />;
  }
  return (
    <>
      <NotKnown command={saveCommandOf(session.task.taskId)} what="the change was saved" />
      {inConflict(edits) ? (
        <Conflict session={session} />
      ) : (
        refusal !== undefined && (
          <p role="alert" className="flex flex-wrap items-center gap-2.5 text-bad">
            {refusal}
            <ConsoleButton small onClick={() => void session.save()}>
              Try again
            </ConsoleButton>
          </p>
        )
      )}
    </>
  );
}

const Gone = ({ session }: { readonly session: Session }) => (
  <p role="alert" className="flex flex-wrap items-center gap-2.5 text-bad">
    The task was deleted elsewhere, so what was typed here cannot be saved.
    <ConsoleButton
      small
      onClick={() => {
        session.keep("theirs");
      }}
    >
      Drop what was typed
    </ConsoleButton>
  </p>
);

/** The versions of each field that was changed here and is another in the draft, and the choice between them. */
function Conflict({ session }: { readonly session: Session }) {
  const { edits } = session.snapshot();
  return (
    <section role="alert" aria-label="Changed elsewhere" className="flex flex-col gap-2.5">
      <p className="flex flex-wrap items-center gap-2.5 text-bad">
        {edits.lost.length > 0
          ? "The draft was changed since, by a save from here of which no answer came or by somebody else."
          : "The task was changed elsewhere while it was edited here."}{" "}
        Nothing is saved until you choose.
        <ConsoleButton
          small
          look="draft"
          onClick={() => {
            session.keep("mine");
          }}
        >
          Keep mine
        </ConsoleButton>
        <ConsoleButton
          small
          onClick={() => {
            session.keep("theirs");
          }}
        >
          Take the current one
        </ConsoleButton>
      </p>
      {versionsOf(edits)}
    </section>
  );
}

function versionsOf(edits: Edits<TaskValues>) {
  const { original, mine, current } = edits;
  const typed = typedKeys(edits);
  const moved = changedKeys(original.values, current.values).filter(key => !typed.includes(key));
  const inBoth = changedKeys(mine.values, current.values).filter(key => typed.includes(key));
  return (
    <>
      <div className="flex max-h-[300px] flex-col gap-2.5 overflow-auto">
        {inBoth.map(key => (
          <FieldVersions
            key={key}
            label={fieldLabels[key]}
            original={shownText(original.values, key)}
            mine={shownText(mine.values, key)}
            current={shownText(current.values, key)}
          />
        ))}
      </div>
      {moved.length > 0 && (
        <p className="text-muted-foreground">
          Changed only elsewhere, and kept either way: {moved.map(key => fieldLabels[key]).join(", ")}
        </p>
      )}
    </>
  );
}
