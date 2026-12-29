// The types of the document, and a function for each operation, which sends its request through src/send.ts.
export default {
  api: {
    input: { target: './openapi.yaml' },
    // No `clean`: it would empty the target's directory, which holds openapi.json. The script empties it first.
    output: {
      client: 'fetch',
      target: './src/generated/client.ts',
      schemas: './src/generated/types',
      // With an index the client imports the directory by its name, which Node's module resolution refuses.
      indexFiles: false,
      override: {
        // Enums as unions of literals, so the types hold no values.
        enumGenerationType: 'union',
        mutator: { path: './src/send.ts', name: 'send' },
        // Each function resolves with the answer itself, not with an object of its status, headers and body.
        fetch: { includeHttpResponseReturnType: false },
      },
    },
  },
};
