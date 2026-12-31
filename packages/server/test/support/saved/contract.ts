/** What a made-up task says that it takes and gives, for the tests that are of something else. */
export const plainContract = {
  description: "Made up",
  inputSchemaText: '{"type":"object"}',
  outputSchemaText: '{"type":"object"}',
  limitsText: "{}",
} as const;

/** The same as a product has it. */
export const parsedContract = {
  description: plainContract.description,
  input: { type: "object" },
  output: { type: "object" },
  limits: {},
} as const;
