import type { RunStatus } from "@quasit/api";

import { cn } from "../components/ui/utils.js";
import { ConsoleButton } from "../controls/button.js";
import { Panel, PanelTitle } from "../controls/panel.js";

import { RunChart } from "./chart-view.js";
import { periods, periodWords, type RunStats, tiles } from "./metrics.js";
import { TileView } from "./tile.js";
import type { Period } from "./query.js";

interface Props {
  readonly stats: RunStats | undefined;
  readonly error: string | undefined;
  /** No run matches at all, which the panel says instead of showing zeros. */
  readonly none: boolean;
  readonly period: Period;
  readonly onPeriod: (period: Period) => void;
  /** Narrows the table below to runs with a status. */
  readonly onShow: (status: RunStatus) => void;
}

function panelHeading(period: Period, onPeriod: (period: Period) => void) {
  return (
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
  );
}

function figures(stats: RunStats, period: Period, onShow: (status: RunStatus) => void) {
  return (
    <>
      <div className="grid grid-cols-4 rounded-md border">
        {tiles(stats, period, Date.now()).map((tile, index) => (
          <TileView key={tile.title} tile={tile} first={index === 0} onShow={onShow} />
        ))}
      </div>
      <RunChart slices={stats.slices} period={period} byStatus={stats.byStatus} />
    </>
  );
}

/**
 * The run figures as the design's panel draws them: the period's heading and its choice, four tiles, and the chart of
 * the period's slices. While the figures are read it says so.
 */
export function MetricsPanel({ stats, error, none, period, onPeriod, onShow }: Props) {
  return (
    <Panel role="region" aria-labelledby="runs-figures" className="gap-3.5">
      {panelHeading(period, onPeriod)}
      {error !== undefined && <p className="text-bad">{error}</p>}
      {stats === undefined && error === undefined && <p className="text-ink-2">Loading run counts from the server…</p>}
      {stats && none && (
        <p className="max-w-[70ch] text-ink-2">
          No runs yet. Counts appear here once a workflow is switched on, or once you run a task by hand or test one.
        </p>
      )}
      {stats && !none && figures(stats, period, onShow)}
    </Panel>
  );
}
