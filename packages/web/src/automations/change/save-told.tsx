import { FieldError } from "../../controls/form.js";

import { ConflictNote, type FieldWords, versionRows } from "./conflict-note.js";
import { intoView, NotKnown } from "./not-known.js";
import type { SaveEnd } from "./save-end.js";

interface Props<Entry> {
  readonly end: SaveEnd<Entry>;
  readonly name: string;
  /** The command that saves it, or nothing where a question tells what nobody knows of it. */
  readonly action: string | undefined;
  /** The entry as it is typed, in words. */
  readonly typed: FieldWords;
  readonly wordsOf: (stored: Entry) => FieldWords;
  /** Go on with what the server has. */
  readonly onLoad: (stored: Entry) => void;
}

/** What came of the last attempt to save a form that no field holds. */
export function SaveTold<Entry>({ end, name, action, typed, wordsOf, onLoad }: Props<Entry>) {
  const { refused, conflict } = end;
  const stored = conflict?.stored;
  return (
    <>
      {action !== undefined && <NotKnown action={action} what={name + " was saved"} />}
      {refused !== undefined && (
        <span role="alert" ref={intoView} className="scroll-mb-20">
          <FieldError>{refused}</FieldError>
        </span>
      )}
      {conflict && (
        <ConflictNote
          name={name}
          rows={stored && versionRows(typed, wordsOf(stored))}
          onLoad={() => {
            if (stored) {
              onLoad(stored);
            }
          }}
        />
      )}
    </>
  );
}
