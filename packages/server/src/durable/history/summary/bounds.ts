/** How much is read at most for one answer. Both are positive integers. */
export interface ReadBounds {
  /** How many runs are read at once. */
  readonly pageSize: number;
  readonly maxPages: number;
}
