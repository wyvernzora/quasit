import { ConsoleButton } from "../../controls/button.js";
import { FieldError } from "../../controls/form.js";

/** What a field is called and how it reads, as it is typed and as the server has it. */
export type VersionRow = readonly [label: string, typed: string, stored: string];

interface Props {
  readonly name: string;
  /** Nothing where the server has the entry no more. */
  readonly rows: readonly VersionRow[] | undefined;
  /** Drop what is typed for what the server has. */
  readonly onLoad: () => void;
}

/** That an entry of the settings changed or went since its form was opened, with both versions of what differs. */
export function ConflictNote({ name, rows, onLoad }: Props) {
  if (!rows) {
    return <FieldError>{name} was deleted on the server, so these changes were not saved.</FieldError>;
  }
  return (
    <div role="alert" className="flex flex-col items-start gap-2.5">
      <FieldError>{name} changed on the server since this form was opened, so these changes were not saved.</FieldError>
      <table className="w-full table-fixed text-left text-[12.5px] [overflow-wrap:anywhere] [&_td]:py-1 [&_td]:pr-3 [&_td]:align-top">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">In this form</th>
            <th scope="col">On the server</th>
          </tr>
        </thead>
        <tbody>
          {rows
            .filter(([, typed, stored]) => typed !== stored)
            .map(([label, typed, stored]) => (
              <tr key={label} className="border-t border-hairline">
                <th scope="row">{label}</th>
                <td>{typed || "—"}</td>
                <td>{stored || "—"}</td>
              </tr>
            ))}
        </tbody>
      </table>
      <ConsoleButton small onClick={onLoad}>
        Load the server’s version
      </ConsoleButton>
    </div>
  );
}
