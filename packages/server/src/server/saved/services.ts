import type { SavedServices } from "../../api/saved/services.js";
import { askToCancel } from "../../durable/cancellation/request.js";
import { selectorsOpener } from "../../durable/frames/saved-run/argument.js";
import { sealedInputReader } from "../../durable/history/input.js";
import { runTraceReader, traceLimits } from "../../durable/history/inspect/read.js";
import type { SealedReads } from "../../durable/history/read-pool.js";
import { listClassifiedRuns } from "../../durable/history/summary/list.js";
import { readClassifiedStats } from "../../durable/history/summary/stats.js";
import { runTreeReader } from "../../durable/history/tree/read.js";
import { engineEpoch } from "../../durable/library.js";
import type { RunsState } from "../../durable/runs.js";
import type { Operating } from "../../saved/activate/selection.js";
import type { openSavedChecks } from "../../saved/check/open.js";
import { type CheckRules, saveContextOf } from "../../saved/check/rules.js";
import { BodyReader } from "../../saved/input/reader.js";
import type { LiveInstallation } from "../../saved/install/live.js";
import { admittedToShowConversation } from "../../saved/read/conversation.js";
import { SavedRunReader } from "../../saved/read/reader.js";
import type { Requesting } from "../../saved/start/request.js";
import type { Admitting } from "../../saved/start/start.js";
import { caseResultsFrom } from "../../saved/tested/case-results.js";
import type { TestSources } from "../../saved/tested/prove.js";
import { testResultReader } from "../../saved/tested/result.js";
import { postgresInterruptionStore } from "../../store/interruptions/store.js";
import type { PostgresStores } from "../../store/open/postgres.js";
import type { Queryable } from "../../store/queryable.js";
import { admissionOf, isKept } from "../../store/saved/admitted/runs.js";
import { scheduleSkips } from "../../store/schedules/start.js";
import { spentHours } from "../../store/spend/hours.js";

import type { CheckedConfig } from "./config.js";
import { liveSettings } from "./context.js";
import type { InstalledContracts } from "./contracts.js";
import type { OpenedSessions } from "./database.js";
import { offeredTools } from "./offered.js";
import { ownTools } from "./tools.js";

/** Well below the time of the route, which reads the tree of the run first. */
const argumentLimits = { maxConcurrent: 4, timeoutMs: 10_000 };

/** A test is read by its argument and then by its steps, so no more of the one are of use than of the other. */
const testLimits = { ...argumentLimits, maxConcurrent: traceLimits.maxConcurrent };

/**
 * One for each place of the readers of trees and of arguments and of the two that read tests, one for what tells of the
 * runs that have ended and one for the state of the automations, which no place limits.
 */
export const sealedSessions =
  traceLimits.maxConcurrent + argumentLimits.maxConcurrent + 2 * testLimits.maxConcurrent + 1 + 1;

/** Whoever is let in may do all. */
export const allowed = () => Promise.resolve(true);

export interface ServedParts {
  readonly config: CheckedConfig;
  readonly installationId: string;
  readonly decide: PostgresStores["decide"];
  readonly sessions: Pick<OpenedSessions, "reads" | "changes" | "library">;
  readonly sealed: SealedReads;
  readonly rules: CheckRules;
  readonly operating: Pick<Operating, "contextOf" | "contracts" | "check">;
  readonly live: SavedServices["live"];
  readonly contracts: Pick<InstalledContracts, "ask" | "lastOf">;
  readonly checks: Pick<ReturnType<typeof openSavedChecks>, "draft" | "selections">;
  readonly isReady: () => boolean;
  readonly runsState: RunsState;
  readonly admitting: Admitting;
  /** It rejects while nobody may start a run. */
  readonly transact: Requesting["transact"];
  readonly notices: SavedServices["notices"];
  readonly polls: SavedServices["polls"];
  readonly inference: { readonly providers?: SavedServices["providers"] };
}

/** What every run is admitted with, whoever or whatever starts it. */
export const admittingOf = (
  { keys }: Pick<CheckedConfig, "keys">,
  reads: OpenedSessions["reads"],
  live: Pick<LiveInstallation, "prepare" | "gates">,
  { rules, contracts }: Pick<ServedParts, "rules" | "contracts">,
): Admitting => ({
  ...{ reads, keys, epoch: engineEpoch, tools: ownTools, contextOf: rules.contextOf },
  toolsOf: connection => contracts.lastOf(connection)?.tools ?? [],
  gates: { prepare: gates => live.prepare(gates), isAbsent: gate => live.gates.isAbsent(gate) },
});

/** What of a run's conversation may be told: what its admission allowed, for as long as what is live does too. */
export const conversationRule = (reads: Queryable) => ({
  atAdmission: async (runId: string) => {
    const admission = await admissionOf(reads, runId);
    return admission !== undefined && admittedToShowConversation(reads, admission.selectors.settings);
  },
  now: async () => (await liveSettings(reads)).settings.server.captureConversation,
});

/** What tests are read with, in places that who looks at runs does not take. */
const testSources = ({ config: { keys }, sessions: { reads }, sealed }: ServedParts): TestSources => ({
  ...{ db: reads, open: selectorsOpener(keys) },
  sealedInput: sealedInputReader(sealed, testLimits),
  readTrace: runTraceReader({ sessions: sealed, keys }),
});

/** What tells of the runs, or asks for one to stop. */
function readingOf({ config: { keys }, sessions, sealed }: ServedParts, tests: TestSources): SavedServices["runs"] {
  const { reads, changes, library } = sessions;
  const sources = { db: reads, interruptions: postgresInterruptionStore(reads), skips: scheduleSkips(reads) };
  const listing = { ...sources, library };
  const saved = new SavedRunReader({
    admissionOf: runId => admissionOf(reads, runId),
    sealedInput: sealedInputReader(sealed, argumentLimits),
    ...{ open: selectorsOpener(keys), db: reads, limits: argumentLimits },
  });
  return {
    list: query => listClassifiedRuns(listing, query),
    stats: query => readClassifiedStats(listing, query),
    tokens: (from, to) => spentHours(reads, from, to),
    read: runTreeReader({ ...sources, library: sealed, sessions: sealed, keys, rule: conversationRule(reads) }),
    selection: asked => saved.selection(asked),
    source: asked => saved.source(asked),
    testResult: testResultReader(tests),
    stop: asking => askToCancel(changes, asking),
  };
}

/** Without the IDs of the runs concerned, which the API does not tell. */
const toldState = (state: RunsState): SavedServices["runsState"] =>
  state.status === "held" ? { state: "held", reason: state.reason } : { state: "running" };

/** What the operations on saved tasks are carried out with. */
export function servicesOf(parts: ServedParts): SavedServices {
  const { config, decide, sessions, sealed, rules, live, checks, admitting, transact } = parts;
  const { reads } = sessions;
  const { receiptKey, sealSecret, log } = config;
  const stored = { decide, reads, receiptKey };
  const tests = testSources(parts);
  return {
    ...{ installationId: parts.installationId, ready: parts.isReady, log, reader: new BodyReader() },
    ...{ mayRead: allowed, mayStart: allowed, mayStop: allowed, rules, live, checks: checks.selections },
    runsState: toldState(parts.runsState),
    ...{ readView: read => sealed.readView(read), polls: parts.polls, notices: parts.notices },
    providers: parts.inference.providers ?? [],
    mayReadRun: (session, _, runId) => isKept(session, runId),
    runs: readingOf(parts, tests),
    tools: offeredTools(async () => (await liveSettings(reads)).settings.connections, parts.contracts),
    saving: {
      ...{ ...stored, maySave: allowed, contextOf: saveContextOf(rules) },
      onSaved: () => void checks.draft.wake(),
    },
    reviewing: {
      ...{ ...stored, rules, mayPublish: allowed, checks: checks.selections },
      caseResults: caseResultsFrom(tests),
    },
    operating: { ...stored, ...parts.operating, sealSecret, mayOperate: allowed },
    starting: { ...admitting, receiptKey, mayStart: allowed, transact },
  };
}
