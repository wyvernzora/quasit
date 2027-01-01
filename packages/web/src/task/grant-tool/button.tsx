import type { ComponentProps } from "react";

import { useSay } from "../../controls/toast.js";
import { shortName } from "../../tasks/sets.js";
import type { TaskView } from "../view.js";

import { grantedText } from "./grant.js";
import { Opener } from "./opener.js";
import { ToolPicker } from "./tool-picker.js";
import { readTools } from "./tools.js";

interface Props extends Pick<ComponentProps<typeof Opener>, "open" | "onOpen"> {
  readonly view: TaskView;
}

/** The button under what a task may call and the picker of what else it may, whose opening reads the tools. */
export function GrantTool({ view, open, onOpen }: Props) {
  const say = useSay();
  const { session, values, row } = view;
  return (
    <Opener
      text="Grant a tool"
      className="col-start-5"
      open={open}
      onOpen={opens => {
        onOpen(opens);
        if (opens) {
          void readTools();
        }
      }}
      picker={closing => (
        <ToolPicker
          view={view}
          closing={closing}
          onGrant={(picked, tools) => {
            session.edit({ tools: [...values.tools, ...tools] });
            void session.save().then(isSaved => {
              if (isSaved) {
                say(grantedText(picked, shortName(row.task.name)), "draft");
              }
            });
          }}
        />
      )}
    />
  );
}
