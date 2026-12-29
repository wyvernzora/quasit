import { codeHash } from "../../routes/hashes.js";
import { shortName } from "../../tasks/sets.js";

import { addressOf, type TaskFile } from "./files.js";

interface Props {
  readonly task: { readonly name: string; readonly path: string };
  readonly files: readonly TaskFile[];
  /** The file in view by its path in the task, which the task may not have; none until it is known. */
  readonly shown: string | undefined;
}

/** The bar's name of the file in view, which chooses another of the task's by the address. */
export function FileChoice({ task, files, shown }: Props) {
  const missing = !files.some(({ name }) => name === shown);
  return (
    <select
      name="file"
      aria-label="File"
      className="-ml-1.5 max-w-full min-w-0 rounded-md border border-input bg-card px-1.5 py-1 font-mono text-[12.5px] font-semibold focus-visible:outline-solid"
      value={shown}
      onChange={event => {
        location.hash = codeHash(task.name, addressOf(files, event.target.value));
      }}
    >
      {missing && <option value={shown}>{shown === undefined ? task.path : shortName(task.name) + "/" + shown}</option>}
      {files.map(({ name, label }) => (
        <option key={name} value={name}>
          {label}
        </option>
      ))}
    </select>
  );
}
