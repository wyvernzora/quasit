import type { ComponentProps } from "react";

import { Table, TableBody, TableCell, TableHead, TableRow } from "../components/ui/table.js";
import { cn } from "../components/ui/utils.js";

/** A table as the design draws one: a white box with a hairline under each row, on shadcn's table. */
export function DataTable({ className, ...props }: ComponentProps<typeof Table>) {
  return (
    <Table
      className={cn("border-separate border-spacing-0 overflow-clip rounded-lg border bg-card text-[14px]", className)}
      {...props}
    />
  );
}

/** The table's rows, the last with no hairline under it. */
export function DataBody({ className, ...props }: ComponentProps<typeof TableBody>) {
  return <TableBody className={cn("[&_tr:last-child_td]:border-b-0", className)} {...props} />;
}

/** A row, which the design does not highlight under the pointer. */
export function DataRow({ className, ...props }: ComponentProps<typeof TableRow>) {
  return <TableRow className={cn("border-0 hover:bg-transparent", className)} {...props} />;
}

/** A column's heading: small, muted and on the sunken surface. */
export function HeadCell({ className, ...props }: ComponentProps<typeof TableHead>) {
  return (
    <TableHead
      scope="col"
      className={cn(
        "h-auto border-b border-hairline bg-secondary px-3 py-[9px] text-[12.5px] font-semibold text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

/** A cell, its text free to wrap. */
export function Cell({ className, ...props }: ComponentProps<typeof TableCell>) {
  return <TableCell className={cn("border-b border-hairline px-3 py-[9px] whitespace-normal", className)} {...props} />;
}
