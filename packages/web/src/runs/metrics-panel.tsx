import { cn } from "../components/ui/utils.js";
import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { Panel, PanelTitle } from "../controls/panel.js";

import { RunChart } from "./chart-view.js";
import { periods, periodWords, type RunStats, type Tile, tiles } from "./metrics.js";
import type { Period } from "./query.js";

interface Props {
  readonly stats: RunStats | undefined;
  readonly error: string | undefined;
  /** No run matches at all, which the panel says instead of showing zeros. */
  readonly none: boolean;
  readonly period: Period;
  readonly onPeriod: (period: Period) => void;
  /** Narrows the table below to runs with a status. */
  readonly onShow: (status: string) => void;
}

const marks = { failed: "text-bad", ok: "text-ok", running: "text-run" } as const;

function TileView({ tile, first, onShow }: { tile: Tile; first: boolean; onShow: Props["onShow"] }) {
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

/**
 * The run figures as the design's panel draws them: the period's heading and its choice, four tiles, and the chart of
 * the period's slices. While the figures are read it says so.
 */
export function MetricsPanel({ stats, error, none, period, onPeriod, onShow }: Props) {
  return (
    <Panel role="region" aria-labelledby="runs-figures" className="gap-3.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <PanelTitle id="runs-figures">Runs in {periodWords(period).words}</PanelTitle>
        <span className="flex-1" />
        <div role="group" aria-label="Period" className="inline-flex overflow-hidden rounded-md border border-input">
          {periods.map(({ id, label }, index) => (
            <ConsoleButton
              key={id}
              small
              aria-pressed={id === period}
              className={cn(
                "rounded-none border-0",
                index > 0 && "border-l border-input",
                id === period && "bg-now text-now-foreground hover:bg-now",
              )}
              onClick={() => {
                onPeriod(id);
              }}
            >
              {label}
            </ConsoleButton>
          ))}
        </div>
      </div>
      {error !== undefined && <p className="text-bad">{error}</p>}
      {stats === undefined && error === undefined && <p className="text-ink-2">Loading run counts from the server…</p>}
      {stats && none && (
        <p className="max-w-[70ch] text-ink-2">
          No runs yet. Counts appear here once a workflow is switched on, or once you run a task by hand or test one.
        </p>
      )}
      {stats && !none && (
        <>
          <div className="grid grid-cols-4 rounded-md border">
            {tiles(stats, period, Date.now()).map((tile, index) => (
              <TileView key={tile.title} tile={tile} first={index === 0} onShow={onShow} />
            ))}
          </div>
          <RunChart slices={stats.slices} period={period} byStatus={stats.byStatus} />
        </>
      )}
    </Panel>
  );
}
