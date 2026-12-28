// Types only: with `schemas` and no `target`, orval writes the models and no client.
export default {
  api: {
    input: { target: './openapi.yaml' },
    output: {
      schemas: './src/generated/types',
      indexFiles: true,
      clean: true,
      // Enums as unions of literals, so the generated files hold types and no values.
      override: { enumGenerationType: 'union' },
    },
  },
};
