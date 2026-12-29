import { Icon } from "../controls/icon.js";

/** Words on the draft in a table's cell, in its violet with its icon. */
export const DraftMarkText = ({ children }: { readonly children: string }) => (
  <span className="inline-flex items-center gap-1.5 font-semibold text-draft-ink">
    <Icon name="draft" />
    {children}
  </span>
);
