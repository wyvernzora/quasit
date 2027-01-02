import { TableHeader } from "../../../components/ui/table.js";
import { cn } from "../../../components/ui/utils.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../../../controls/data-table.js";

import type { CompareRow } from "./rows.js";

const cellText = "px-2 py-[5px] align-top [overflow-wrap:anywhere]";

interface Props {
  readonly rows: readonly CompareRow[];
  /** The numbers of the two tests. */
  readonly one: number;
  readonly other: number;
}

/** What each row names, with its mark, and what either test has of it. */
export function CompareTable({ rows, one, other }: Props) {
  return (
    <DataTable isComparison className="table-fixed text-[12px]">
      <TableHeader>
        <DataRow>
          <HeadCell className="w-[34%] bg-muted px-2">Call or input</HeadCell>
          <HeadCell className="bg-muted px-2">Test {String(one)}</HeadCell>
          <HeadCell className="bg-muted px-2">Test {String(other)}</HeadCell>
        </DataRow>
      </TableHeader>
      <DataBody className="[&_tr:last-child_th]:border-b-0">
        {rows.map((row, index) => (
          <DataRow key={String(index)}>
            <th
              scope="row"
              className={cn(cellText, "border-b border-hairline text-left font-mono text-[12.5px] font-semibold")}
            >
              {row.label}
              {row.mark && (
                <span
                  className={"block font-sans font-normal " + (row.mark === "differs" ? "text-warn" : "text-ink-2")}
                >
                  {row.mark}
                </span>
              )}
            </th>
            <Cell className={cellText}>{row.one}</Cell>
            <Cell className={cellText}>{row.other}</Cell>
          </DataRow>
        ))}
      </DataBody>
    </DataTable>
  );
}
