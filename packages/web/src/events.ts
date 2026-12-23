/** A recorded value, or a mark that the capture policy hid it. */
export interface Payload {
  readonly value?: unknown;
  readonly redacted?: true;
  readonly redactedPaths?: readonly (readonly string[])[];
}

export type Outcome = "succeeded" | "failed" | "cancelled";
export type Mode = "pinned" | "mocked" | "live" | "refused";

/** One message of an inference task's conversation, as the run history records it. */
export type Message = Readonly<Record<string, unknown>> & { readonly role: string };

/** The events of a run's trace that the page reads, as `GET /runs/<runId>` answers them. */
export type RunEvent = { readonly at: number } & (
  | {
      readonly type: "started";
      readonly invocationId: string;
      readonly parentId?: string;
      readonly name: string;
      readonly driver: string;
      readonly revision?: string;
      readonly mode?: Mode;
      /** In a test run, the tool was bound without its connection, which could not list its tools. */
      readonly unlisted?: true;
      readonly input?: Payload;
    }
  | {
      readonly type: "finished";
      readonly invocationId: string;
      readonly status: Outcome;
      readonly output?: Payload;
      readonly error?: string;
      readonly errorText?: string;
    }
  | { readonly type: "message"; readonly invocationId: string; readonly message: Message }
  | { readonly type: "retry"; readonly invocationId: string; readonly reason: string }
  | { readonly type: "ended"; readonly status: Outcome; readonly error?: string }
);
