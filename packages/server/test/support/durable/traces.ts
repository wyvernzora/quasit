import { inspect } from "node:util";

import { expect, vi } from "vitest";

import { asAdmin } from "../store/admin.ts";

/** The columns of the library's schema, whatever their type, that hold the text in any row. */
export async function columnsHolding(text: string, database: string) {
  const listed = await asAdmin(
    `SELECT format('%I.%I', table_name, column_name) AS place, format('%I.%I', table_schema, table_name) AS source,
       data_type,
       quote_ident(column_name) AS field
     FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name)
     WHERE table_schema = 'dbos' AND table_type = 'BASE TABLE' ORDER BY place`,
    database,
  );
  const columns = listed.rows as { place: string; source: string; data_type: string; field: string }[];
  // Its text is hexadecimal, so the search would not see what it holds.
  expect(columns.filter(column => column.data_type === "bytea")).toEqual([]);
  // One statement: every column of every table, each cast to text.
  const holding = columns.map(
    ({ place, source, field }) =>
      `SELECT '${place}' AS place WHERE EXISTS (SELECT FROM ${source} WHERE strpos(${field}::text, $1) > 0)`,
  );
  const { rows } = await asAdmin(holding.join(" UNION ALL "), database, [text]);
  return (rows as { place: string }[]).map(({ place }) => place).sort();
}

/** What the process writes through the console, which is where the library logs, while `work` runs. */
export async function logged(work: () => Promise<void>) {
  const methods = ["debug", "log", "info", "warn", "error"] as const;
  const spies = methods.map(method => vi.spyOn(console, method).mockImplementation(() => undefined));
  try {
    await work();
    return inspect(
      spies.flatMap(spy => spy.mock.calls),
      { depth: 20, showHidden: true, maxStringLength: null, maxArrayLength: null },
    );
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
  }
}
