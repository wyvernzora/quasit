/** A recorded value, or a mark that the capture policy hid it. */
export interface Payload {
  readonly value?: unknown;
  readonly redacted?: true;
  readonly redactedPaths?: readonly (readonly string[])[];
}

/** Token counts as a call reported them. A count that is missing is unknown; `complete` is false for a partial report. */
export type TokenUsage = Readonly<Partial<Record<UsageCategory, number>>> & { readonly complete: boolean };

export type UsageCategory =
  "input" | "output" | "cacheRead" | "cacheWrite" | "totalTokens" | "cacheWrite1h" | "reasoning" | "imageOutput";

export type Outcome = "succeeded" | "failed" | "cancelled";
export type Mode = "pinned" | "mocked" | "live" | "refused";

/** One message of an inference task's conversation, as the run history records it. */
export type Message = Readonly<Record<string, unknown>> & { readonly role: string };

/** The events of a run's trace that the page reads, as `GET /runs/<runId>` answers them. */
export type RunEvent = { readonly at: number } & (
  | {
      readonly type: "started";
      /** Present when the call waited for a slot: when it was made. `at` is when it left the queue. */
      readonly queuedAt?: number;
      readonly invocationId: string;
      readonly parentId?: string;
      readonly name: string;
      readonly driver: string;
      readonly revision?: string;
      readonly mode?: Mode;
      /** In a test run, the tool was bound without its connection, which could not list its tools. */
      readonly unlisted?: true;
      /** A call to a tool that declared that it only reads. */
      readonly readOnly?: true;
      readonly input?: Payload;
    }
  | {
      readonly type: "finished";
      readonly invocationId: string;
      readonly status: Outcome;
      readonly output?: Payload;
      readonly error?: string;
      readonly errorText?: string;
      /** The usage the call itself reported, summed over its attempts, without its children's. */
      readonly usage?: TokenUsage;
    }
  | { readonly type: "message"; readonly invocationId: string; readonly message: Message }
  | { readonly type: "retry"; readonly invocationId: string; readonly reason: string }
  | { readonly type: "ended"; readonly status: Outcome; readonly error?: string }
);
