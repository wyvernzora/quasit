import { encodeJson } from "../../../durable/encode-json.js";
import { RecordRefusal } from "../../../durable/refusal.js";
import type { ObjectId } from "../../identity/ids.js";
import type { CheckContext, ConnectionContext } from "../context.js";
import type { Interface, KnownBuiltin, KnownConnection, ToolInterface } from "../job.js";

import type { TaskLinks } from "./links.js";
import { CheckRefusal } from "./refusal.js";

export interface AskedConnection extends ConnectionContext {
  /** Only these are asked for. */
  readonly wanted: readonly string[];
}

export type ConnectionAnswer =
  | {
      /** `listed` by the server now, or `seen` when it last could be asked. */
      readonly state: "listed" | "seen";
      /** Where the server was when it said so, and the generation of its tools then. */
      readonly destination: string;
      readonly contracts: string;
      /** Those of the tools asked for that it has. */
      readonly tools: readonly ToolInterface[];
    }
  /** Nothing is known of its tools. */
  | { readonly state: "unknown" };

export interface BuiltinAnswer {
  readonly generation: string;
  readonly tools: readonly (Interface & { readonly id: ObjectId })[];
}

/**
 * Where the host learns what the tools of others take and give. It asks no tool to do anything. What it answers is held
 * to the context of the check, copied and bounded, but it has to bound itself what it reads.
 */
export interface ContractSource {
  readonly builtins: (ids: readonly ObjectId[], signal: AbortSignal) => Promise<BuiltinAnswer>;
  readonly connection: (asked: AskedConnection, signal: AbortSignal) => Promise<ConnectionAnswer>;
}

export interface ContractLimits {
  /** Of the JSON text of all interfaces of one check. */
  readonly contractBytes: number;
  /** After it a source counts as one that could not be asked. */
  readonly contractTimeoutMs: number;
}

/** Copies what a source gives, as long as all of it together fits. */
function copier(limit: number) {
  let room = limit;
  return <Copied extends Interface>(given: Copied): Copied => {
    try {
      const text = encodeJson(given, room);
      room -= Buffer.byteLength(text);
      return JSON.parse(text) as Copied;
    } catch (error) {
      // Too large, or nested too deeply.
      throw error instanceof RecordRefusal ? new CheckRefusal("selection_too_large") : error;
    }
  };
}

const unknown: ConnectionAnswer = { state: "unknown" };

/** Nothing once `signal` aborts, or if the source fails, also if it does not heed the signal. */
async function answerOf<Answer>(ask: () => Promise<Answer>, signal: AbortSignal): Promise<Answer | undefined> {
  // One that throws at once rejects too.
  const asked = (async () => await ask())();
  const { promise: stopped, resolve } = Promise.withResolvers<undefined>();
  const stop = () => {
    resolve(undefined);
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    return await Promise.race([asked.catch(() => undefined), stopped]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

type Copy = ReturnType<typeof copier>;

/** An answer for another destination or generation is not of this check. What was seen only once then says nothing. */
function knownConnection(
  { wanted, ...context }: AskedConnection,
  answer: ConnectionAnswer,
  copy: Copy,
): KnownConnection {
  const { id, name } = context;
  if (answer.state === "unknown") {
    return { id, name, basis: null, tools: [] };
  }
  const isPresent = answer.destination === context.destination && answer.contracts === context.contracts;
  if (!isPresent && answer.state === "listed") {
    throw new CheckRefusal("context_changed");
  }
  const names = new Set(wanted);
  const given = answer.tools.filter(({ tool }) => names.has(tool));
  // A run takes nothing from a server that lists a tool twice.
  if (!isPresent || new Set(given.map(({ tool }) => tool)).size < given.length) {
    return { id, name, basis: null, tools: [] };
  }
  const tools = given.map(({ tool, description, input, output, schemaTier }) =>
    copy({ tool, description, input, output, ...(schemaTier && { schemaTier }) }),
  );
  return { id, name, basis: answer.state === "listed" ? "listed" : "same destination", tools };
}

async function knownBuiltins(
  source: ContractSource,
  { builtins, generations }: CheckContext,
  { ids, signal, copy }: { readonly ids: ReadonlySet<ObjectId>; readonly signal: AbortSignal; readonly copy: Copy },
): Promise<readonly KnownBuiltin[]> {
  const wanted = builtins.filter(({ id }) => ids.has(id));
  if (wanted.length === 0) {
    return builtins.map(({ id, name }) => ({ id, name }));
  }
  const answer = await answerOf(
    () =>
      source.builtins(
        wanted.map(({ id }) => id),
        signal,
      ),
    signal,
  );
  if (!answer) {
    throw new CheckRefusal("failed");
  }
  const byId = new Map(answer.tools.map(tool => [tool.id, tool]));
  if (answer.generation !== generations.builtins || !wanted.every(({ id }) => byId.has(id))) {
    throw new CheckRefusal("context_changed");
  }
  return builtins.map(({ id, name }) => {
    const found = ids.has(id) ? byId.get(id) : undefined;
    const { description, input, output } = found ?? {};
    const known = description !== undefined && input && output && copy({ description, input, output });
    return { id, name, ...(known && { known }) };
  });
}

/** What the tools that these links lead to take and give. Only those are asked for, and each source once. */
export async function knownContracts(
  source: ContractSource,
  context: CheckContext,
  links: readonly TaskLinks[],
  { contractBytes, contractTimeoutMs }: ContractLimits,
) {
  const signal = AbortSignal.timeout(contractTimeoutMs);
  const copy = copier(contractBytes);
  const wanted = Map.groupBy(
    links.flatMap(({ tools }) => tools),
    ({ id }) => id,
  );
  const ids = new Set(links.flatMap(({ builtins }) => builtins));
  const asked = context.connections.map(connection => ({
    ...connection,
    wanted: [...new Set(wanted.get(connection.id)?.map(({ tool }) => tool))],
  }));
  const [builtins, answers] = await Promise.all([
    knownBuiltins(source, context, { ids, signal, copy }),
    Promise.all(
      asked.map(async one =>
        one.wanted.length > 0 ? ((await answerOf(() => source.connection(one, signal), signal)) ?? unknown) : unknown,
      ),
    ),
  ]);
  return { builtins, connections: asked.map((one, index) => knownConnection(one, answers[index] ?? unknown, copy)) };
}
