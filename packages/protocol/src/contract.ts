import { z } from 'zod';

export const VERSION = 1;
export const SUBMIT = 'submit_response';
export const MAX_FRAME = 1024 * 1024;
export const codes = {
  invalid: -32602,
  method: -32601,
  internal: -32603,
  unauthorized: -32001,
  version: -32002,
  unavailable: -32003,
  busy: -32004,
  closed: -32005,
  cancelled: -32006,
  timeout: -32007,
  limit: -32008,
  structured: -32009,
  provider: -32010,
  tool: -32011,
  disconnected: -32012,
} as const;

export class QuasitError extends Error {
  override name = 'QuasitError';
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export type Json = string | number | boolean | null | Json[] | JsonObject;
export interface JsonObject {
  [key: string]: Json;
}
const id = z.string().min(1).max(256);
const object = z.custom<JsonObject>(
  (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
);
const effort = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const descriptor = z.strictObject({
  name: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .refine((name) => name !== SUBMIT),
  description: z.string().max(4096),
  inputSchema: object,
});
const positive = z.int().positive().max(2147483647);
export const limitsSchema = z.strictObject({
  timeoutMs: positive,
  maxTurns: positive,
  maxToolCalls: positive,
  maxCorrections: z.int().nonnegative(),
  maxOutputBytes: positive.max(MAX_FRAME / 2),
});
const worker = z.strictObject({
  id,
  limits: limitsSchema,
  maxSessions: positive,
  idleMs: positive,
});
const model = z.strictObject({ id, reasoningEfforts: z.array(effort) });
const session = z.strictObject({ sessionId: id });
const turn = session.extend({ turnId: id });
const toolCall = turn.extend({ callId: id, name: id, arguments: object });
const update = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), delta: z.string() }),
  z.strictObject({
    type: z.literal('tool'),
    name: id,
    status: z.enum(['started', 'finished', 'failed']),
  }),
  z.strictObject({ type: z.literal('usage'), input: z.number(), output: z.number() }),
  z.strictObject({
    type: z.literal('retry'),
    reason: z.enum(['validation', 'missing', 'batch', 'provider', 'compaction']),
  }),
]);
const result = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text: z.string() }),
  z.strictObject({ type: z.literal('structured'), output: object }),
]);
const empty = z.strictObject({});
export const requests = {
  initialize: z.strictObject({ version: z.int(), token: z.string().min(1).max(4096) }),
  'workers/list': empty,
  'workers/describe': z.strictObject({ worker: id }),
  'models/list': z.strictObject({ worker: id }),
  'session/new': z.strictObject({
    worker: id,
    model: id,
    reasoningEffort: effort.optional(),
    instructions: z.string().max(32768).optional(),
    tools: z.array(descriptor).max(64).default([]),
    metadata: object.optional(),
    ...limitsSchema.partial().shape,
  }),
  'session/prompt': turn.extend({ prompt: z.string().min(1), outputSchema: object.optional() }),
  'session/cancel': turn,
  'session/close': session,
  'tools/call': toolCall,
};
export const responses = {
  initialize: z.strictObject({ version: z.literal(VERSION), capabilities: z.array(id) }),
  'workers/list': z.array(worker),
  'workers/describe': worker,
  'models/list': z.array(model),
  'session/new': session,
  'session/prompt': result,
  'session/cancel': empty,
  'session/close': empty,
  'tools/call': z.strictObject({ output: z.json() }),
};
export const notification = turn.extend({ event: update });
export type Method = keyof typeof requests;
export type Params<M extends Method> = z.output<(typeof requests)[M]>;
export type Reply<M extends Method> = z.output<(typeof responses)[M]>;
export type Result = z.infer<typeof result>;
export type Update = z.infer<typeof update>;
export type ToolDescriptor = z.infer<typeof descriptor>;
export type Limits = z.infer<typeof limitsSchema>;
export type Model = z.infer<typeof model>;
export type SessionOptions = Params<'session/new'>;
export type Handlers = { [M in Method]?: (params: Params<M>) => Reply<M> | Promise<Reply<M>> };
