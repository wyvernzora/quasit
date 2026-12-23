import { useState } from "react";

import { entries, hiddenAt, type Path, scalarText, size, startsOpen, summary } from "./json-tree.js";

interface Props {
  readonly value: unknown;
  readonly hidden: readonly Path[];
  readonly path?: Path;
  readonly label?: string | undefined;
}

/**
 * A JSON value as a tree of native disclosures, every text in it shown as text. A value the capture policy hid inside
 * the payload is marked as redacted in place of the `null` the trace records for it. A container renders what it holds
 * only while it is open, so a large one that starts collapsed costs one line.
 */
export function JsonView({ value, hidden, path = [], label }: Props) {
  const count = size(value);
  const [open, setOpen] = useState(() => count !== undefined && startsOpen(path.length, count));
  const key = label === undefined ? null : <span className="json-key">{JSON.stringify(label)}: </span>;
  if (value === null && hiddenAt(hidden, path))
    return (
      <div className="json-line">
        {key}
        <span className="state redacted">redacted</span>
      </div>
    );
  if (count === undefined)
    return (
      <div className="json-line">
        {key}
        <span className={"json-" + (value === null ? "null" : typeof value)}>{scalarText(value)}</span>
      </div>
    );
  return (
    <details
      className="json"
      open={open}
      onToggle={event => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary>
        {key}
        <span className="json-summary">{summary(value, count)}</span>
      </summary>
      {open && (
        <div className="json-children">
          {entries(value)?.map(([name, item]) => (
            <JsonView
              key={name}
              value={item}
              hidden={hidden}
              path={[...path, name]}
              label={Array.isArray(value) ? undefined : name}
            />
          ))}
        </div>
      )}
    </details>
  );
}
