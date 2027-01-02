import type { SavedRunStatsSlicesItem } from "@quasit/api";

import { allSucceeded, bars, chartHeight, chartSummary } from "./chart.js";
import type { Period } from "./query.js";

interface ChartProps {
  readonly slices: readonly SavedRunStatsSlicesItem[];
  readonly period: Period;
  /** The height of the tallest bar in pixels. */
  readonly height?: number;
  /** The line beside the legend, in place of the totals. */
  readonly sum?: string;
  /** The period's runs by status, which tell whether the runs that did not fail all succeeded. */
  readonly byStatus?: Readonly<Record<string, number>>;
}

/** The diagonal red stripes the design draws failures in. */
export const stripes = "bg-[repeating-linear-gradient(45deg,var(--bar-bad)_0_3px,var(--bar-stripe)_3px_6px)]";

function legend(rest: string, total: string) {
  return (
    <div className="flex flex-wrap items-center gap-3.5 text-[12.5px] text-ink-2">
      <span className="inline-flex items-center gap-1.5">
        <span className={"size-3 " + rest} />
        {rest === "bg-bar" ? "Succeeded" : "Not failed"}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className={"size-3 " + stripes} />
        Failed, striped and stacked on top
      </span>
      <span className="flex-1" />
      <strong>{total}</strong>
    </div>
  );
}

/**
 * The runs of a period as one bar per slice, drawn with plain elements: the runs that did not fail in green when the
 * period's counts show they all succeeded, else in a neutral grey, failed ones striped and stacked on top, an axis
 * label under some bars and a tooltip on each, then the legend and the totals, or `sum` in their place.
 */
export function RunChart({ slices, period, height = chartHeight, sum, byStatus }: ChartProps) {
  const shown = bars(slices, period, height);
  const { line, label } = chartSummary(slices, period, byStatus);
  const rest = allSucceeded(slices, byStatus) ? "bg-bar" : "bg-muted-foreground/45";
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div
        role="img"
        aria-label={label}
        className="flex items-end gap-[3px] border-b-[1.5px] border-input pt-1.5"
        style={{ height }}
      >
        {shown.map((bar, index) => (
          <div key={index} title={bar.tip} className="flex h-full flex-1 flex-col justify-end">
            {bar.failed > 0 && <div className={stripes + " rounded-t-[2px]"} style={{ height: bar.failed }} />}
            <div className={rest} style={{ height: bar.rest }} />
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
      {legend(rest, sum ?? line)}
    </div>
  );
}
