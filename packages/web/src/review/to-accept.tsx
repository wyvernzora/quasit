import type { ReviewView } from "@quasit/api/internal";

import { Help, Panel, PanelTitle } from "../controls/panel.js";

import type { Names } from "./names.js";
import { accept } from "./opened/accept.js";

type Item = ReviewView["required"][number];

interface Props {
  readonly required: readonly Item[];
  /** Why nothing can be accepted, or none. */
  readonly blocked: string | undefined;
  readonly accepted: ReadonlySet<string>;
  readonly error: string | undefined;
  readonly names: Names;
}

const checkedAgainst: Readonly<Record<Item["basis"], string>> = {
  pinned: "what the task's author wrote down of it",
  "same destination": "what the same server said of it before",
};

/** What nobody could find out, each thing with its own box. A box stays ticked, since nothing accepted is taken back. */
export function ToAccept({ required, blocked, accepted, error, names }: Props) {
  if (required.length === 0) {
    return null;
  }
  return (
    <Panel role="region" aria-label="To accept">
      <PanelTitle>To accept</PanelTitle>
      <Help>The server could not ask for these tools. {blocked ?? "Accept each one to publish."}</Help>
      {required.map(({ itemId, taskId, alias, connectionId, tool, basis }) => (
        <label key={itemId} className="flex items-start gap-2 [overflow-wrap:anywhere]">
          <input
            type="checkbox"
            className="mt-1"
            disabled={blocked !== undefined}
            checked={accepted.has(itemId)}
            onChange={() => void (accepted.has(itemId) || accept(itemId))}
          />
          <span>
            <span className="font-mono text-[12px] font-semibold">{names.connection(connectionId) + "/" + tool}</span>
            {` in ${names.task(taskId)}, as ${alias}. Its use was checked against ${checkedAgainst[basis]}.`}
          </span>
        </label>
      ))}
      {error !== undefined && (
        <span role="alert" className="font-medium text-bad">
          {error}
        </span>
      )}
    </Panel>
  );
}
