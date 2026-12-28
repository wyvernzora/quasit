import { type ReactNode, useState } from "react";

import { ConsoleButton } from "../controls/button.js";

import { cut } from "./bindings.js";

/** Boxes in a column that shows the first eight and a button for the rest, so many boxes do not push the page. */
export function BoxColumn<T>({
  items,
  render,
}: {
  readonly items: readonly T[];
  readonly render: (item: T) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const { shown, hidden } = cut(items, all);
  return (
    <>
      <ul className="flex flex-col gap-1.5">
        {shown.map((item, index) => (
          <li key={index}>{render(item)}</li>
        ))}
      </ul>
      {hidden > 0 && (
        <ConsoleButton
          small
          className="self-start"
          onClick={() => {
            setAll(true);
          }}
        >
          Show all {items.length}
        </ConsoleButton>
      )}
    </>
  );
}
