export interface ReadLimits {
  /** How many reads may be under way at once. A positive integer. */
  readonly maxConcurrent: number;
  /** How long a caller waits for its read. A positive integer that a timer can hold. */
  readonly timeoutMs: number;
}

/**
 * What makes a read if there is a place for it, and otherwise answers what it is given as `full`. It answers nothing if
 * the read fails or is late. A read keeps its place until it has settled, also when its caller has given up, so it must
 * end by a limit of its own.
 */
export function boundedReads({ maxConcurrent, timeoutMs }: ReadLimits) {
  let underWay = 0;
  const placed = async <T>(read: () => Promise<T>) => {
    underWay += 1;
    try {
      return await read();
    } finally {
      underWay -= 1;
    }
  };
  return async <T>(read: () => Promise<T>, full?: T): Promise<T | undefined> =>
    underWay < maxConcurrent ? answerWithin(placed(read), timeoutMs) : full;
}

/** Undefined if the answer is late or an error, which can quote what the database holds. */
export async function answerWithin<T>(answer: Promise<T>, timeoutMs: number) {
  const late = Promise.withResolvers<undefined>();
  const timer = setTimeout(late.resolve, timeoutMs, undefined);
  try {
    return await Promise.race([answer, late.promise]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
