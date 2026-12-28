import { cn } from "../components/ui/utils.js";

import { type IconName, icons } from "./icons.js";

// The symbols are the page's own constant markup, never text it receives.
const symbols = Object.entries(icons)
  .map(([name, body]) => `<symbol id="i-${name}" viewBox="0 0 16 16">${body}</symbol>`)
  .join("");

/** The icons as one sprite, put on the page once, which every `Icon` refers to. */
export function IconSprite() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true">
      <defs dangerouslySetInnerHTML={{ __html: symbols }} />
    </svg>
  );
}

/** One of the design's icons, 16 pixels square unless sized, in the current colour, hidden from assistive technology. */
export function Icon({ name, className }: { readonly name: IconName; readonly className?: string }) {
  return (
    <svg className={cn("ic", className)} aria-hidden="true">
      <use href={"#i-" + name} />
    </svg>
  );
}
