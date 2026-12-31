/** One statement carries no more, unless one version alone is larger. A statement has a time limit. */
const maxBatchBytes = 4 * 1024 * 1024;

/** The items in their order, in lists of bounded size. */
export function batchesOf<Item>(items: readonly Item[], bytesOf: (item: Item) => number): Item[][] {
  const batches: Item[][] = [];
  let room = 0;
  for (const item of items) {
    const bytes = bytesOf(item);
    const last = batches.at(-1);
    if (last && bytes <= room) {
      last.push(item);
      room -= bytes;
    } else {
      batches.push([item]);
      room = maxBatchBytes - bytes;
    }
  }
  return batches;
}
