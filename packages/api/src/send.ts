/** Sends one operation's request, whose `url` is its path and query without an origin, and resolves with the answer. */
export type Sender = (url: string, request: RequestInit) => Promise<unknown>;

/** Every member is optional because the generated functions take their options as optional. */
export interface SendOptions extends RequestInit {
  readonly via?: Sender;
}

/** What every generated function calls: it hands the request to `via`, which holds each rule about sending it. */
export async function send<Answer>(url: string, options: SendOptions): Promise<Answer> {
  const { via, ...request } = options;
  if (via === undefined) {
    throw new Error("An operation needs a function to send its request, given as `via` in its options");
  }
  return (await via(url, request)) as Answer;
}

// TypeScript's library does not have it yet.
const { rawJSON } = JSON as unknown as { rawJSON: (text: string) => unknown };

/** What the generated functions give `JSON.stringify`, which alone writes a negative zero as `0`. */
export const signedZero = (_key: string, value: unknown) => (Object.is(value, -0) ? rawJSON("-0") : value);
