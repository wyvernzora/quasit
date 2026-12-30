import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";

/** The database of the library as it is launched now. */
export function launchedLibrary() {
  const library = DBOSExecutor.globalInstance?.systemDatabase;
  if (!library) {
    throw new Error("The library is not launched");
  }
  return library;
}

/** Do `first` before the library stores such a thing, until its next launch. A step comes with its number. */
export function beforeStoring(
  what: "recordOperationResult" | "recordWorkflowOutput" | "recordWorkflowError",
  first: (step: unknown) => Promise<unknown>,
) {
  const library = launchedLibrary();
  const store = library[what].bind(library) as (...given: unknown[]) => Promise<unknown>;
  Object.assign(library, {
    [what]: async (...given: unknown[]) => {
      await first(given[1]);
      return store(...given);
    },
  });
}

/** A gate that notes how many have come to it. */
export function gate() {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  let come = 0;
  return {
    come: () => come,
    pass: () => {
      come += 1;
      return promise;
    },
    open: () => {
      resolve(undefined);
    },
  };
}
