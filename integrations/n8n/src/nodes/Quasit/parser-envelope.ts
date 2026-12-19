interface Parser {
  schema?: { parseAsync(value: unknown): Promise<unknown> };
  parse(text: string, callbacks?: undefined, mapError?: (error: Error) => Error): Promise<unknown>;
}

/**
 * v1.3 unwraps a sole nested "output" after applying its schema transformations.
 * Observe that parse on a per-call receiver, leaving the host parser and schema untouched.
 * Only restore the envelope when the parser returned its exact child by reference.
 */
export async function parseEnvelope(parser: Parser, ...args: Parameters<Parser["parse"]>) {
  const { schema } = parser;
  if (typeof schema?.parseAsync !== "function") return parser.parse(...args);

  let envelope: unknown;
  const observed = {
    async parseAsync(value: unknown) {
      envelope = await schema.parseAsync(value);
      return envelope;
    },
  };
  const receiver: unknown = Object.create(parser, { schema: { value: observed } });
  const parsed = await parser.parse.call(receiver, ...args);
  if (envelope && typeof envelope === "object" && "output" in envelope && envelope.output === parsed) return envelope;
  return parsed;
}
