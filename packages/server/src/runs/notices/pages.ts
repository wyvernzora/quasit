export const pageSize = 100;

interface Paged<Item> {
  /** So many items of `pageSize` after this one, or the first. Undefined if they could not be read. */
  readonly read: (after: Item | undefined) => Promise<readonly Item[] | undefined>;
  readonly work: (item: Item) => Promise<void>;
  /** No page is read and no item is begun once it has aborted. */
  readonly stopping: AbortSignal;
}

/** Do the work for one item after another until a page is not full. Answers whether it came to the end. */
export async function throughPages<Item>({ read, work, stopping }: Paged<Item>): Promise<boolean> {
  let page: readonly Item[] | undefined;
  do {
    page = stopping.aborted ? undefined : await read(page?.at(-1));
    for (const item of page ?? []) {
      if (stopping.aborted) {
        return false;
      }
      await work(item);
    }
  } while (page?.length === pageSize);
  return page !== undefined;
}
