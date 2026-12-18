import { globSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

import { compile } from 'json-schema-to-typescript';

const cwd = fileURLToPath(new URL('../schemas/', import.meta.url));
const files = globSync('**/*.json', { cwd })
  .map((file) => file.replaceAll('\\', '/'))
  .sort();
const documents = Object.fromEntries(
  files.map((file) => [file, JSON.parse(readFileSync(cwd + file, 'utf8'))]),
);
const methods = files.filter((file) => file.startsWith('methods/'));
const references = (part) =>
  Object.fromEntries(
    methods.map((file) => [
      file.slice('methods/'.length, -'.json'.length),
      file + '#/definitions/' + part,
    ]),
  );
const requests = references('params');
const responses = references('result');

function object(properties) {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

function registry(refs) {
  return object(
    Object.fromEntries(Object.entries(refs).map(([method, $ref]) => [method, { $ref }])),
  );
}

// Compile one root so methods that reference the same schema share a TypeScript type.
const wire = object({
  requests: registry(requests),
  responses: registry(responses),
  notification: { $ref: 'notification.json' },
  frame: { $ref: 'frame.json' },
  limits: { $ref: 'limits.json' },
});
const types = await compile(wire, 'Wire', {
  cwd,
  ignoreMinAndMaxItems: true,
  $refOptions: { resolve: { http: false } },
  bannerComment: '// Generated from packages/protocol/schemas. Do not edit.',
});
const version = documents['methods/initialize.json'].definitions.result.properties.version.const;
const submit = documents['tool.json'].properties.name.not.const;
const output = `${types}
export const documents: Record<string, import("ajv").AnySchemaObject> = ${JSON.stringify(documents, null, 2)};
export const requests = ${JSON.stringify(requests, null, 2)} as const;
export const responses = ${JSON.stringify(responses, null, 2)} as const;
export const VERSION = ${JSON.stringify(version)};
export const SUBMIT = ${JSON.stringify(submit)};
`;
const target = new URL('../src/wire.generated.ts', import.meta.url);
if (!existsSync(target) || readFileSync(target, 'utf8') !== output) writeFileSync(target, output);
