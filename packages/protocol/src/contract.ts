import { registry, validator } from "./validator.js";
import {
  requests as requestRefs,
  responses as responseRefs,
  type Wire,
  type ToolDescriptor,
} from "./wire.generated.js";

export { VERSION, SUBMIT, type Model, type ToolDescriptor, type Update, type Result } from "./wire.generated.js";

/** Validated session options. Ajv supplies an empty tool list when the client omits it. */
export type SessionOptions = Wire["requests"]["session/new"] & { tools: ToolDescriptor[] };
type Requests = Wire["requests"] & { "session/new": SessionOptions };

export type Method = keyof Requests;
export type Params<M extends Method> = Requests[M];
export type Reply<M extends Method> = Wire["responses"][M];
/** Methods this side of a connection serves. Each handler receives validated parameters. */
export type Handlers = { [M in Method]?: (params: Params<M>) => Reply<M> | Promise<Reply<M>> };

export const requests = registry<Requests>(requestRefs);
export const responses = registry<Wire["responses"]>(responseRefs);
export const notification = validator<Wire["notification"]>("notification.json");
