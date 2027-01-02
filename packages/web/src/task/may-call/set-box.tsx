import { Fragment } from "react";

import type { IconName } from "../../controls/icons.js";
import { Box } from "../../overview/box.js";
import type { ToolSet } from "../grant-tool/sets.js";

import type { SetBox } from "./boxes.js";

const icons: Readonly<Record<ToolSet["kind"], IconName>> = {
  ...{ task: "task", connection: "conn", builtin: "cube", gone: "broken" },
};

interface Props {
  readonly box: SetBox;
  readonly id?: string;
  readonly popup?: "dialog";
  readonly onClick: () => void;
}

/** The box of a set: its name, and how much of it there is and what is wrong with that. */
export const ToolSetBox = ({ box: { set, line, isFaulty }, ...props }: Props) => (
  <Box
    {...props}
    icon={icons[set.kind]}
    title={set.name}
    bad={isFaulty}
    sub={line.map(({ text, warns }, index) => (
      <Fragment key={text}>
        {index > 0 && ", "}
        <span className={warns ? "font-semibold text-warn" : undefined}>{text}</span>
      </Fragment>
    ))}
  />
);
