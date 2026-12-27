import { Chip } from "./chip.js";
import { Icon } from "./icon.js";

/**
 * The box for asking for a change to the code, drawn as the design has it but disabled: the server cannot take a
 * request yet, which its chip and its description say.
 */
export function AskBox() {
  return (
    <div
      role="search"
      aria-label="Ask for a change"
      className="flex min-h-10 max-w-[820px] min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-[10px] border border-field bg-card pr-1.5 pl-3.5"
    >
      <Icon name="ask" className="text-draft-ink" />
      <input
        type="text"
        name="ask"
        disabled
        aria-label="Ask for a change to the code"
        aria-describedby="ask-planned"
        placeholder="Ask for a change, or press /"
        className="min-h-9 min-w-[150px] flex-1 border-0 bg-transparent outline-0 placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
      <span id="ask-planned" className="sr-only">
        Asking for a change is not available yet.
      </span>
      <Chip tone="note" icon="cap1" className="rounded-full [&>svg]:size-3">
        Planned
      </Chip>
    </div>
  );
}
