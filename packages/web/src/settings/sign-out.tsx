import { ConsoleButton } from "../controls/button.js";
import { DialogButton, FormDialog } from "../controls/dialog.js";

interface Props {
  /** Of the provider. */
  readonly name: string;
  readonly onSignOut: () => void;
}

/** Sign out, which asks first. */
export const SignOutButton = ({ name, onSignOut }: Props) => (
  <DialogButton
    look="danger"
    dialog={close => (
      <FormDialog
        title={`Sign out of ${name}?`}
        onClose={close}
        onSubmit={() => {
          close();
          onSignOut();
        }}
      >
        <p>Tasks that use {name} will fail until somebody signs in again.</p>
        <div className="flex gap-2">
          <ConsoleButton type="submit" look="risk">
            Sign out
          </ConsoleButton>
          <ConsoleButton type="button" onClick={close}>
            Cancel
          </ConsoleButton>
        </div>
      </FormDialog>
    )}
  >
    Sign out
  </DialogButton>
);
