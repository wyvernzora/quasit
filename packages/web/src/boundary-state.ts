/** What the view's error boundary holds: the address in view, and the error its screen threw rendering there. */
export interface BoundaryState {
  readonly at: string;
  readonly error?: string | undefined;
}

/** The state once the address is `at`: a new address drops the error, so that its screen is shown again. */
export const afterAddress = ({ at }: { readonly at: string }, state: BoundaryState): BoundaryState | null =>
  at === state.at ? null : { at, error: undefined };

/** The state once a screen threw `error` while rendering: the message of an `Error`, else its text. */
export const afterError = (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) });
