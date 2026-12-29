import { cn } from "../components/ui/utils.js";
import { Icon } from "../controls/icon.js";

/** A sidebar row: a section's link or the fold toggle. */
export const row = "flex min-h-[38px] items-center gap-2.5 rounded-md px-2.5";

/** The sidebar's fold toggle: a checkbox drawn as a row, its icon turned while folded. */
export function foldToggle(folded: boolean, setFolded: (folded: boolean) => void) {
  return (
    <label
      title="Fold or unfold the sidebar"
      className={cn(
        row,
        "relative cursor-pointer hover:bg-sidebar-hover has-focus-visible:outline-3 has-focus-visible:outline-offset-1 has-focus-visible:outline-ring has-focus-visible:outline-solid",
      )}
    >
      <input
        type="checkbox"
        aria-label="Fold sidebar"
        checked={folded}
        onChange={event => {
          setFolded(event.target.checked);
        }}
        className="pointer-events-none absolute m-0 size-px opacity-0"
      />
      <Icon name="fold" className={cn(folded && "-scale-x-100")} />
      {!folded && <span>Fold sidebar</span>}
    </label>
  );
}
