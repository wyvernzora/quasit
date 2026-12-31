import { Fragment, type ReactNode } from "react";

/** Terms with what each stands for, one to a line. */
export function Facts({ rows }: { readonly rows: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2">
      {rows.map(([term, value]) => (
        <Fragment key={term}>
          <dt className="text-[12.5px] text-muted-foreground">{term}</dt>
          <dd className="m-0 [overflow-wrap:anywhere]">{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
