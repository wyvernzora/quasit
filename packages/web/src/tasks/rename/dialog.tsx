import type { ComponentProps } from "react";

import { Help } from "../../controls/panel.js";
import { SaveDialog } from "../save-dialog.js";

/** What a save of a name or a set may have done, where nobody knows. */
export const savedWhat = "the change was saved";

/** Asks for another name of a task or a set. */
export const RenameDialog = ({
  children,
  ...props
}: Omit<ComponentProps<typeof SaveDialog>, "look" | "label" | "what">) => (
  <SaveDialog {...props} look="now" label="Save, applies now" what={savedWhat}>
    {children}
    <Help>This holds at once, also for the live version, and is not reviewed.</Help>
  </SaveDialog>
);
