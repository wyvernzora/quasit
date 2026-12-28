import { ConsoleButton } from "../../controls/button.js";
import { FieldError } from "../../controls/form.js";

interface Props {
  readonly name: string;
  readonly conflict: "changed" | "gone";
  /** Drop the edits for the workflow as the server stores it. */
  readonly onLoad: () => void;
}

/** Why a save did not write: the workflow changed on the server since the form read it, or it is gone. */
export function ConflictNote({ name, conflict, onLoad }: Props) {
  if (conflict === "gone") {
    return <FieldError>{name} was deleted on the server, so these changes were not saved.</FieldError>;
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2.5">
      <FieldError>{name} changed on the server since this form was opened, so these changes were not saved.</FieldError>
      <ConsoleButton small onClick={onLoad}>
        Load the server’s version
      </ConsoleButton>
    </div>
  );
}
