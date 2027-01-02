import type { ComponentProps } from "react";

import { Table, TableBody, TableCell, TableHead, TableRow } from "../components/ui/table.js";
import { cn } from "../components/ui/utils.js";

type TableProps = ComponentProps<typeof Table> & {
  /** Whether the columns say what is compared, so that they stay columns in any place. */
  readonly isComparison?: boolean;
};

/**
 * A table as the design draws one: a white box with a hairline under each row, on shadcn's table. Where its place is too
 * narrow for columns, the cells of a row stand one after the other and wrap.
 */
export function DataTable({ isComparison = false, className, ...props }: TableProps) {
  return (
    <div className={isComparison ? undefined : "@container/rows"}>
      <Table
        className={cn(
          "border-separate border-spacing-0 overflow-clip rounded-lg border bg-card text-[14px] @max-3xl/rows:text-[13px]",
          "@max-[35rem]/rows:block @max-[35rem]/rows:min-w-0 @max-[35rem]/rows:[&_thead]:sr-only",
          className,
        )}
        {...props}
      />
    </div>
  );
}

/** The table's rows, the last with no hairline under it. */
export function DataBody({ className, ...props }: ComponentProps<typeof TableBody>) {
  return <TableBody className={cn("[&_tr:last-child_td]:border-b-0 @max-[35rem]/rows:block", className)} {...props} />;
}

type RowProps = ComponentProps<typeof TableRow> & {
  /** Whether something is wrong with what it tells, which tints it. */
  readonly isBad?: boolean;
};

/** A row, which the design does not highlight under the pointer. */
export function DataRow({ isBad = false, className, ...props }: RowProps) {
  return (
    <TableRow
      className={cn(
        isBad ? "border-0 bg-row-bad hover:bg-row-bad" : "border-0 hover:bg-transparent",
        "@max-[35rem]/rows:flex @max-[35rem]/rows:flex-wrap @max-[35rem]/rows:items-center @max-[35rem]/rows:gap-x-3.5 @max-[35rem]/rows:gap-y-1.5 @max-[35rem]/rows:border-b @max-[35rem]/rows:border-hairline @max-[35rem]/rows:px-3 @max-[35rem]/rows:py-2.5 @max-[35rem]/rows:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

/** A column's heading: small, muted and on the sunken surface. */
export function HeadCell({ className, ...props }: ComponentProps<typeof TableHead>) {
  return (
    <TableHead
      scope="col"
      className={cn(
        "h-auto border-b border-hairline bg-secondary px-3 py-[9px] text-[12.5px] font-semibold whitespace-normal @max-3xl/rows:px-2 text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

type CellProps = ComponentProps<typeof TableCell> & {
  /** The heading of its column, where the value does not tell what it is once the headings are gone. */
  readonly label?: string;
};

/** A cell, its text free to wrap. */
export function Cell({ label, className, children, ...props }: CellProps) {
  return (
    <TableCell
      className={cn(
        "border-b border-hairline px-3 py-[9px] whitespace-normal @max-3xl/rows:px-2 @max-[35rem]/rows:border-b-0 @max-[35rem]/rows:px-0 @max-[35rem]/rows:py-0",
        className,
      )}
      {...props}
    >
      {label !== undefined && (
        <span className="hidden text-[12.5px] text-muted-foreground @max-[35rem]/rows:inline">{label} </span>
      )}
      {children}
    </TableCell>
  );
}
