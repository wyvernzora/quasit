import type { ReactNode } from "react";

interface Props {
  readonly title: string;
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
  readonly children: ReactNode;
}

/** A collapsible section of the call pane, whose open state the pane keeps so that it holds from one call to the next. */
export function DetailSection({ title, open, onToggle, children }: Props) {
  return (
    <details
      className="section"
      open={open}
      onToggle={event => {
        if (event.currentTarget.open !== open) onToggle(event.currentTarget.open);
      }}
    >
      <summary>
        <h3>{title}</h3>
      </summary>
      {open && children}
    </details>
  );
}
