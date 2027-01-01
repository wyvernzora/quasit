import { AssertionError } from "node:assert";
import { setImmediate, setTimeout } from "node:timers/promises";

import {
  createEngine,
  evaluateRun,
  type EvaluatedRun,
  type EvaluationHost,
  type HostTool,
  inMemoryCatalog,
  type Invocation,
  type Journal,
  type JournalBodies,
  type JournalStep,
  type JsonObject,
  type Recorded,
  type SavedStep,
  type TaskDriver,
  type TaskRevision,
} from "@quasit/core";

import { type Handler, object } from "./test-run.js";

export interface JournalRecord {
  readonly position: number;
  readonly name: string;
  /** The body as JSON text, as a real journal would have it. */
  readonly body: string;
}

// TypeScript's library does not have it yet.
const { rawJSON } = JSON as unknown as { rawJSON: (text: string) => unknown };

/** The value as JSON text. `JSON.stringify` would write a negative zero as `0`. */
const textOf = (value: unknown) =>
  JSON.stringify(value, (_key, value: unknown) => (Object.is(value, -0) ? rawJSON("-0") : value));

/** When every step of a journal takes its position, unless a test gives it a clock. */
export const issuedAt = 1_700_000_000_000;

const savedStep = ({ name }: JournalRecord): SavedStep => {
  const { kind, path } = JSON.parse(name) as JournalStep;
  return { name, kind, path };
};

/** A saved step that no evaluation of these tests takes. */
export const beyond = (position: number): JournalRecord => ({
  position,
  name: '{"path":"9","kind":"open"}',
  body: "{}",
});

/** A journal that holds `saved` from earlier attempts. `records` has those and then this attempt's, as they became durable. */
export function memoryJournal(saved: readonly JournalRecord[] = [], clock = () => issuedAt) {
  const records = [...saved];
  const issued: string[] = [];
  const journal: Journal = {
    saved: new Map(saved.map(record => [record.position, savedStep(record)])),
    name: (step: JournalStep) => textOf(step),
    async record<K extends keyof JournalBodies>(
      position: number,
      name: string,
      _step: unknown,
      write: (at: number) => Promise<JournalBodies[K]>,
    ) {
      issued.push(name);
      const at = clock();
      let record = saved.find(one => one.position === position);
      if (!record) {
        record = { position, name, body: textOf({ ...(await write(at)), at }) };
        records.push(record);
      }
      return JSON.parse(record.body) as Recorded<K>;
    },
  };
  return { ...journal, records, issued };
}

/** What a journal holds, by position: `<position> <kind> <path>`, and how a call ended. */
export function outline(records: readonly JournalRecord[]) {
  const line = ({ position, name, body }: JournalRecord) => {
    const { kind, path } = JSON.parse(name) as { kind: string; path: string };
    const { status } = JSON.parse(body) as { status?: string };
    return [position, kind, path, ...(status ? [status] : [])].join(" ");
  };
  return records.toSorted((one, other) => one.position - other.position).map(line);
}

/** How each call of a host tool is recorded to have ended and what it was charged, in the order they ended. */
export function chargesOf(records: readonly JournalRecord[]) {
  const steps = records.map(({ name, body }) => ({
    ...(JSON.parse(name) as { path: string; kind: string }),
    ...(JSON.parse(body) as { status: string; error?: string; chargedBytes?: number }),
  }));
  return steps
    .filter(({ kind }) => kind === "result")
    .map(({ path, status, error, chargedBytes }) => ({ path, status, ...(error && { error }), chargedBytes }));
}

/** The records at these positions alone. */
export const only = (records: readonly JournalRecord[], ...positions: number[]) =>
  records.filter(({ position }) => positions.includes(position));

/** The work, or a rejection that says what is still pending after a second. */
function bounded<T>(what: string, work: Promise<T>): Promise<T> {
  const late = setTimeout(1000, undefined, { ref: false }).then(() => {
    throw new AssertionError({ message: "Still pending after a second: " + what });
  });
  const ended = Promise.race([work, late]);
  // A test may leave it alone.
  ended.catch(() => undefined);
  return ended;
}

/** What the work resolves or rejects with. Work that is still pending at its bound fails the test. */
export const ending = (work: Promise<unknown>) =>
  work.catch((error: unknown) => {
    if (error instanceof AssertionError) {
      throw error;
    }
    return error;
  });

export function hostTool(name: string, execute: HostTool["execute"]): HostTool {
  return { contract: { name, description: name, input: object, output: object }, execute };
}

/** Report as a sandbox does: after the task's first turn and after each reply, once all it then does is done. */
function reporting(invocation: Invocation): Invocation {
  const report = () => void setImmediate().then(() => invocation.drained?.());
  report();
  return {
    ...invocation,
    get limits() {
      return invocation.limits;
    },
    call: (alias, input) => {
      const reply = invocation.call(alias, input);
      void reply.then(report, report);
      return reply;
    },
  };
}

export interface World extends Partial<EvaluationHost> {
  readonly revisions: readonly TaskRevision[];
  readonly handlers: Readonly<Record<string, Handler>>;
  /** Whether the driver reports that it is drained. */
  readonly reports?: boolean;
  /** What the driver waits for as it opens a task. */
  readonly opening?: (name: string) => Promise<unknown>;
  /** What it waits for as it disposes one. */
  readonly disposing?: (name: string) => Promise<unknown>;
}

/** Evaluate `root` against a journal that holds `saved`. */
export function attempt(world: World, saved: readonly JournalRecord[] = [], run: Partial<EvaluatedRun> = {}) {
  return attemptOn(world, memoryJournal(saved), run);
}

export function attemptOn<J extends Journal>(world: World, journal: J, run: Partial<EvaluatedRun> = {}) {
  const { options, ...seen } = hosting(world);
  const { response, result, settled } = evaluateRun(options, { task: "root", input: {}, ...run }, journal);
  return {
    response,
    result: bounded("result", result),
    settled: bounded("settled", settled),
    journal,
    ...seen,
  };
}

/** Run `root` as the served engine does. */
export function serve(world: World) {
  return bounded("the served run", createEngine(hosting(world).options).invoke("root", {}));
}

function hosting(world: World) {
  const { revisions, handlers, reports = true, opening, disposing, drivers, ...host } = world;
  const opened: string[] = [];
  const disposed: string[] = [];
  const signals: AbortSignal[] = [];
  const fake: TaskDriver = {
    versions: [1],
    open: async (_artifact, { name }, invocation) => {
      opened.push(name);
      signals.push(invocation.signal);
      if (opening) {
        await opening(name);
      }
      const handle = handlers[name] ?? (() => Promise.resolve({ ran: name }));
      const start = (input: JsonObject) => handle(reports ? reporting(invocation) : invocation, input);
      const dispose = async () => {
        await setImmediate();
        await disposing?.(name);
        disposed.push(name);
      };
      return { run: start, dispose };
    },
    close: () => Promise.resolve(),
  };
  const options = { tasks: inMemoryCatalog(revisions), drivers: { fake, ...drivers }, policy: () => true, ...host };
  return { options, opened, disposed, signals };
}
