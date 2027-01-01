import { codes, QuasitError } from "@quasit/core";

import type { SavedServices } from "../../api/saved/services.js";
import { inTransaction } from "../../durable/admission/transaction.js";
import type { SealedReads } from "../../durable/history/read-pool.js";
import { engineEpoch } from "../../durable/library.js";
import type { Operating } from "../../saved/activate/selection.js";
import type { openSavedChecks } from "../../saved/check/open.js";
import { type CheckRules, saveContextOf } from "../../saved/check/rules.js";
import { BodyReader } from "../../saved/input/reader.js";
import type { LiveInstallation } from "../../saved/install/live.js";
import type { PostgresStores } from "../../store/open/postgres.js";

import type { CheckedConfig } from "./config.js";
import type { OpenedSessions } from "./database.js";
import { ownTools } from "./tools.js";

/** One for the state of the workflows. */
export const sealedSessions = 1;

/** The one local user, who may do all, since nobody is authenticated. */
export const principal = "local";
export const allowed = () => Promise.resolve(true);

export interface ServedParts {
  readonly config: CheckedConfig;
  readonly installationId: string;
  readonly decide: PostgresStores["decide"];
  readonly sessions: Pick<OpenedSessions, "reads" | "library">;
  readonly sealed: SealedReads;
  readonly rules: CheckRules;
  readonly operating: Pick<Operating, "contextOf" | "contracts" | "check">;
  readonly live: SavedServices["live"] & Pick<LiveInstallation, "prepare" | "gates">;
  readonly checks: Pick<ReturnType<typeof openSavedChecks>, "draft" | "selections">;
  readonly isReady: () => boolean;
  /** Throws while no run may be started. */
  readonly requireStarts: () => void;
}

const unavailable = (message: string) => new QuasitError(codes.unavailable, message);
const unread = () => Promise.reject(unavailable("No run can be read now"));
const noRuns: SavedServices["runs"] = {
  ...{ list: unread, stats: unread, tokens: unread, read: unread, selection: unread, source: unread },
  ...{ testResult: unread, stop: unread },
};
const unpolled = () => unavailable("Nothing can be polled now");
const noPolls: SavedServices["polls"] = {
  poll: () => {
    throw unpolled();
  },
  stop: () => Promise.reject(unpolled()),
};

/** What the operations on saved tasks are carried out with. */
export function servicesOf(parts: ServedParts): SavedServices {
  const { config, decide, sessions, sealed, rules, live, checks, requireStarts } = parts;
  const { reads, library: client } = sessions;
  const { receiptKey, sealSecret, keys, log } = config;
  const stored = { decide, reads, receiptKey };
  return {
    ...{ principal, installationId: parts.installationId, ready: parts.isReady, log, reader: new BodyReader() },
    ...{ mayRead: allowed, mayStart: allowed, mayStop: allowed, rules, live, checks: checks.selections },
    ...{ readView: read => sealed.readView(read), polls: noPolls, notices: { blockers: () => undefined } },
    ...{ mayReadRun: allowed, runs: noRuns },
    saving: {
      ...{ ...stored, maySave: allowed, contextOf: saveContextOf(rules) },
      onSaved: () => void checks.draft.wake(),
    },
    // Nothing executes cases yet, so a review that asks for one finds no result of it.
    reviewing: {
      ...{ ...stored, rules, mayPublish: allowed, checks: checks.selections },
      caseResults: () => Promise.resolve([]),
    },
    operating: { ...stored, ...parts.operating, sealSecret, mayOperate: allowed },
    starting: {
      ...{ reads, keys, epoch: engineEpoch, tools: ownTools, receiptKey, mayStart: allowed },
      gates: { prepare: gates => live.prepare(gates), isAbsent: gate => live.gates.isAbsent(gate) },
      contextOf: rules.contextOf,
      transact: async work => {
        requireStarts();
        return inTransaction({ client, decide }, work);
      },
    },
  };
}
