import { Chip } from "../controls/chip.js";
import { ConsoleButton } from "../controls/button.js";
import { control } from "../controls/form.js";
import { Icon } from "../controls/icon.js";
import { Panel, PanelTitle } from "../controls/panel.js";
import { notificationsHash, statusHash } from "../routes/queries.js";
import { TextLink } from "../controls/text-link.js";

import { chipText, type Show, showChoices } from "./words.js";
import type { AttentionRow } from "./rows.js";

interface Props {
  readonly rows: readonly AttentionRow[];
  /** What the panel says with no row. */
  readonly empty: string;
  /** Whether there can be older failed runs of today than those listed. */
  readonly canMiss: boolean;
}

const line = "border-t border-hairline px-4";

/** The Show filter, whose choice the address holds. */
export function ShowFilter({ show }: { readonly show: Show }) {
  return (
    <label className="flex items-center gap-[7px] font-semibold">
      Show
      <select
        name="show"
        className={control}
        value={show}
        onChange={event => {
          location.hash = notificationsHash(event.target.value as Show);
        }}
      >
        {showChoices.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** One row on the design's grid: the kind as a mark, the subject, the detail, when, and the button that opens it. */
function Row({ row }: { readonly row: AttentionRow }) {
  const { open } = row;
  return (
    <div
      className={
        line +
        " grid grid-cols-[156px_minmax(0,0.9fr)_minmax(0,2.3fr)_72px_128px] items-center gap-3 py-2.5 wrap-anywhere xl:grid-cols-[170px_minmax(160px,0.9fr)_minmax(0,2fr)_110px_150px] xl:gap-3.5 @max-3xl:flex @max-3xl:flex-wrap @max-3xl:gap-y-1.5"
      }
    >
      <span className={"inline-flex items-center gap-1.5 font-semibold " + (row.problem ? "text-warn" : "text-bad")}>
        <Icon name={row.problem ? "broken" : "failed"} />
        {row.kind}
      </span>
      <strong>{row.subject}</strong>
      <span className="text-[#2a3038] @max-3xl:basis-full dark:text-ink-2">{row.detail}</span>
      <span className="text-[12.5px] text-muted-foreground">{row.when}</span>
      {open && (
        <ConsoleButton
          small
          className="ml-auto shrink justify-self-end py-1 whitespace-normal"
          onClick={() => {
            location.hash = open.href;
          }}
        >
          {open.text}
        </ConsoleButton>
      )}
    </div>
  );
}

/** The panel of what needs attention: its count in a chip, one row each, or what it says with none. */
export function AttentionPanel({ rows, empty, canMiss }: Props) {
  return (
    <Panel aria-labelledby="needs-attention" className="gap-0 p-0">
      <div className="flex items-center gap-2.5 px-4 py-3">
        <PanelTitle id="needs-attention">Needs attention</PanelTitle>
        {(rows.length > 0 || !canMiss) && (
          <Chip tone={rows.length ? "warn" : "mute"} icon={rows.length ? "broken" : "ok"}>
            {chipText(rows)}
          </Chip>
        )}
      </div>
      {rows.length === 0 && !canMiss && <p className={line + " pt-3 pb-3.5 text-ink-2"}>{empty}</p>}
      {rows.map(row => (
        <Row key={row.key} row={row} />
      ))}
      {canMiss && (
        <p className={line + " pt-3 pb-3.5 text-ink-2"}>
          Not all runs of today were looked at, so older <TextLink href={statusHash("failed")}>failed runs</TextLink>{" "}
          can be missing here.
        </p>
      )}
    </Panel>
  );
}
