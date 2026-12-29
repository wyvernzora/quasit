import type { RunStatus } from "@quasit/api";

import { cn } from "../components/ui/utils.js";
import { Icon } from "../controls/icon.js";

import type { Tile } from "./metrics.js";

const marks = { failed: "text-bad", ok: "text-ok", running: "text-run" } as const;

export function TileView({ tile, first, onShow }: { tile: Tile; first: boolean; onShow: (status: RunStatus) => void }) {
  const { title, value, sub, mark, show } = tile;
  return (
    <div className={cn("flex min-w-0 flex-col gap-[3px] px-3.5 py-2.5", !first && "border-l border-hairline")}>
      <span className="text-[13px] font-semibold text-ink-2">{title}</span>
      <span className="flex items-center gap-[7px] text-[22px] font-semibold tracking-[-0.01em] tabular-nums">
        {mark && <Icon name={mark} className={marks[mark]} />}
        {value}
      </span>
      <span className="text-[12.5px] text-muted-foreground">{sub}</span>
      {show && (
        <button
          aria-label={show.label}
          className="self-start text-[13px] underline underline-offset-2"
          onClick={() => {
            onShow(show.status);
          }}
        >
          {show.text}
        </button>
      )}
    </div>
  );
}
