interface Read {
  readonly error?: string;
  readonly reload: () => void;
}

/** The first of `reads`, each by what it reads, that failed: what, why, and how to read it again. */
export function firstFailure(reads: readonly (readonly [string, Read])[]) {
  const failed = reads.find(([, read]) => read.error !== undefined);
  return failed && { what: failed[0], error: failed[1].error ?? "", onRetry: failed[1].reload };
}
