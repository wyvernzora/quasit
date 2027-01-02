/** A recorded input or output as the page shows it, or that the whole of it was hidden. */
export type Payload =
  | {
      readonly value: unknown;
      readonly redacted?: never;
      /** Where a value was hidden, each as the keys that lead to it, an array's index as its decimal text. */
      readonly redactedPaths?: readonly (readonly string[])[];
    }
  | { readonly redacted: true; readonly value?: never; readonly redactedPaths?: never };
