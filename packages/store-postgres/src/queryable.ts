/** The part of a `pg` Pool or Client the stores use. PGlite's `pg` adapter satisfies it through a `pg` Client. */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
}
