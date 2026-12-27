import { bars, chartHeight, chartSummary } from "./run-chart.js";
import type { Slice } from "./run-metrics.js";
import type { Period } from "./run-query.js";

/** The diagonal red stripes the design draws failures in. */
export const stripes = "bg-[repeating-linear-gradient(45deg,var(--bar-bad)_0_3px,var(--bar-stripe)_3px_6px)]";

/**
 * The runs of a period as one bar per slice, drawn with plain elements: succeeded runs in green, failed ones striped
 * and stacked on top, an axis label under some bars and a tooltip on each, then the legend and the totals.
 */
export function RunChart({ slices, period }: { readonly slices: readonly Slice[]; readonly period: Period }) {
  const shown = bars(slices, period);
  const { line, label } = chartSummary(slices, period);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div
        role="img"
        aria-label={label}
        className="flex items-end gap-[3px] border-b-[1.5px] border-input pt-1.5"
        style={{ height: chartHeight }}
      >
        {shown.map((bar, index) => (
          <div key={index} title={bar.tip} className="flex h-full flex-1 flex-col justify-end">
            {bar.failed > 0 && <div className={stripes + " rounded-t-[2px]"} style={{ height: bar.failed }} />}
            <div className="bg-bar" style={{ height: bar.ok }} />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="flex gap-[3px]">
        {shown.map((bar, index) => (
          <span key={index} className="flex-1 text-center text-[11px] text-muted-foreground">
            {bar.label}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3.5 text-[12.5px] text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 bg-bar" />
          Succeeded
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className={"size-3 " + stripes} />
          Failed, striped and stacked on top
        </span>
        <span className="flex-1" />
        <strong>{line}</strong>
      </div>
    </div>
  );
}
