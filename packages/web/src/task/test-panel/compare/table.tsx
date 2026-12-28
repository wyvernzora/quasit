import { TableHeader } from "../../../components/ui/table.js";
import { cn } from "../../../components/ui/utils.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../../../controls/data-table.js";

import type { CompareRow } from "./rows.js";

const cellText = "px-2 py-[5px] [overflow-wrap:anywhere]";

interface Props {
  readonly rows: readonly CompareRow[];
  /** The numbers of the two tests compared. */
  readonly a: number | undefined;
  readonly b: number | undefined;
}

/** The comparison's table as the design draws it: what each row names, marked when the two tests differ, and each side. */
export function CompareTable({ rows, a, b }: Props) {
  return (
    <DataTable className="text-[12px]">
      <TableHeader>
        <DataRow>
          <HeadCell className="w-[34%] bg-muted">Call or input</HeadCell>
          <HeadCell className="w-[33%] bg-muted">Test {String(a)}</HeadCell>
          <HeadCell className="w-[33%] bg-muted">Test {String(b)}</HeadCell>
        </DataRow>
      </TableHeader>
      <DataBody>
        {rows.map((row, index) => (
          <DataRow key={String(index)}>
            <th
              scope="row"
              className={cn(cellText, "border-b border-hairline text-left font-mono text-[12.5px] font-semibold")}
            >
              {row.key}
              {row.differs && <span className="block font-sans text-[12.5px] font-normal text-warn">differs</span>}
            </th>
            <Cell className={cellText}>{row.a}</Cell>
            <Cell className={cellText}>{row.b}</Cell>
          </DataRow>
        ))}
      </DataBody>
    </DataTable>
  );
}
