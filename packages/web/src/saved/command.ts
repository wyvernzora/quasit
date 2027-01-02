import * as api from "@quasit/api/internal";

import { ApiError, via } from "../api/client.js";

import { settings } from "./settings.js";
import { createStore, type Store } from "./store.js";
import { freshWorkspace, isOfNow, onServerBack, refreshWorkspace, workspace } from "./workspace.js";

/** What came of a command. One that the page could not even send is refused too. */
export type Settled<Answer> =
  { readonly state: "completed"; readonly answer: Answer } | { readonly state: "refused"; readonly error: unknown };

/** With the error of the last try, if that told one, while nobody knows what came of the command. */
export type Outcome<Answer> = Settled<Answer> | { readonly state: "unknown"; readonly error: unknown };

/**
 * `unknown`: it may have been carried out, which nobody could tell. Show that, with a button for `askAgain`, which is
 * called by itself once the server answers again.
 */
export type CommandState = "idle" | "sending" | "unknown";

type Pending = Extract<Awaited<ReturnType<typeof api.lookupReceipt>>, { readonly state: "pending" }>;
/** A command as its function of `@quasit/api/internal` sends it. */
type Operation<Request, Answer> = (
  request: Request,
  options: { readonly via: typeof via },
) => Promise<Answer | Pending>;
/** What the request is made with: an ID of its own, and the workspace as it is now. */
type Given = Pick<api.SavedWorkspace, "heads"> & { readonly requestId: string };

interface Sent<Answer> {
  /** The workspace that it was made for. */
  readonly heads: api.WorkspaceHeads;
  readonly requestId: string;
  readonly send: () => Promise<Answer | Pending>;
}

/** What one button or form of the page sends, one command at a time. */
export interface Command extends Pick<Store<CommandState>, "subscribe" | "useSnapshot"> {
  readonly state: () => CommandState;
  /** What came of the last one, until the next one begins. No secret of the request is in it. */
  readonly outcome: () => Outcome<unknown> | undefined;
  /**
   * Send a command and answer what came of it once that is known, be it only after `askAgain`. Answers nothing, and
   * sends nothing, while an earlier one is not settled, and nothing either once that is given up.
   */
  readonly begin: <Request, Answer extends { readonly state: string }>(
    operation: Operation<Request, Answer>,
    requestOf: (given: Given) => Request,
  ) => Promise<Settled<Answer> | undefined>;
  /** Look an `unknown` one up, and send it again as it was. */
  readonly askAgain: () => void;
  /** Leave an `unknown` one as it is, and forget its request. */
  readonly giveUp: () => void;
}

/** Before each time that a command is looked up and sent again. */
const pausesMs = [500, 2_000, 5_000];

/**
 * The codes of the API that say that nothing was carried out. After any other, after no answer and after one that is not
 * the API's, such as the plain `404` of a proxy, nobody knows.
 */
const refusals: ReadonlySet<string> = new Set<api.SavedFailure["code"]>([
  "invalid",
  "not_found",
  "conflict",
  "limit",
  "unsupported_media_type",
  "rejected",
]);
/** Why a request is refused that the workspace was restored under, which says nothing of what it did before. */
const otherHistory = new Set<unknown>(["installation", "restore_epoch"]);

const isRefusal = (error: unknown, isRepeated: boolean) =>
  error instanceof ApiError && refusals.has(error.code) && !(isRepeated && otherHistory.has(error.details.reason));

async function told<Answer extends { readonly state: string }>(
  send: Sent<Answer>["send"],
  isRepeated: boolean,
): Promise<Outcome<Answer>> {
  try {
    const answer = await send();
    return answer.state === "completed" ? { state: "completed", answer } : { state: "unknown", error: undefined };
  } catch (error) {
    return { state: isRefusal(error, isRepeated) ? "refused" : "unknown", error };
  }
}

/** What its receipt says. A lookup that is refused says nothing of the command. */
async function recorded<Answer>(requestId: string): Promise<Settled<Answer> | undefined> {
  try {
    const found = await api.lookupReceipt({ requestId }, { via });
    // A receipt is told as the command itself is answered.
    return found.state === "completed" ? { state: "completed", answer: found as Answer } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Sent again, but only to a server that just told that it is of the same installation: another one must not get what can
 * hold a secret.
 */
async function toldAgain<Answer extends { readonly state: string }>({ heads, send }: Sent<Answer>) {
  await refreshWorkspace();
  const isSame = workspace.snapshot().error === undefined && isOfNow(heads);
  return isSame ? told(send, true) : ({ state: "unknown", error: undefined } as const);
}

async function recover<Answer extends { readonly state: string }>(sent: Sent<Answer>) {
  let outcome: Outcome<Answer> = { state: "unknown", error: undefined };
  for (const ms of pausesMs) {
    await new Promise(resolve => setTimeout(resolve, ms));
    outcome = (await recorded<Answer>(sent.requestId)) ?? (await toldAgain(sent));
    if (outcome.state !== "unknown") {
      break;
    }
  }
  return outcome;
}

/** The request is copied, so nobody changes it, and each time the same bytes are sent. */
async function prepare<Request, Answer>(
  operation: Operation<Request, Answer>,
  requestOf: (given: Given) => Request,
): Promise<Sent<Answer>> {
  const { heads, requestWindow } = await freshWorkspace();
  const requestId = `${requestWindow}.${crypto.randomUUID()}`;
  const request = structuredClone(requestOf({ heads, requestId }));
  return { heads, requestId, send: () => operation(request, { via }) };
}

/** The request, with the secret that it may have, is held here and by who began it alone, and goes once that is over. */
async function carryOut<Request, Answer extends { readonly state: string }>(
  operation: Operation<Request, Answer>,
  requestOf: (given: Given) => Request,
  isAskedAgain: (soFar: Outcome<Answer>) => Promise<boolean>,
): Promise<Outcome<Answer>> {
  let sent: Sent<Answer>;
  try {
    sent = await prepare(operation, requestOf);
  } catch (error) {
    return { state: "refused", error };
  }
  let outcome = await told(sent.send, false);
  if (outcome.state === "unknown") {
    outcome = await recover(sent);
  }
  while (outcome.state === "unknown" && (await isAskedAgain(outcome))) {
    outcome = await recover(sent);
  }
  return outcome;
}

function createCommand(): Command {
  const { store, set } = createStore<CommandState>("idle");
  let decide: ((isAskedAgain: boolean) => void) | undefined;
  let latest: Outcome<unknown> | undefined;

  // Not with each read: a server that answers all but this command would be sent it without end.
  onServerBack(() => {
    decide?.(true);
  });

  async function isAskedAgain(soFar: Outcome<unknown>) {
    const decision = Promise.withResolvers<boolean>();
    decide = decision.resolve;
    latest = soFar;
    set("unknown");
    const isAsked = await decision.promise;
    set("sending");
    return isAsked;
  }

  return {
    ...{ state: store.snapshot, subscribe: store.subscribe, useSnapshot: store.useSnapshot },
    outcome: () => latest,
    begin: async (operation, requestOf) => {
      if (store.snapshot() !== "idle") {
        return undefined;
      }
      latest = undefined;
      set("sending");
      const outcome = await carryOut(operation, requestOf, isAskedAgain);
      // Before the next one can begin, which then goes by what this one changed.
      await refreshWorkspace();
      latest = outcome;
      set("idle");
      return outcome.state === "unknown" ? undefined : outcome;
    },
    askAgain: () => decide?.(true),
    giveUp: () => decide?.(false),
  };
}

const commands = new Map<string, Command>();

/**
 * The command of what the user does, such as `publish` or `switch/<automationId>`. Its name keeps it while the button
 * that sent it is not drawn, so that the same button drawn again cannot send a second one.
 */
export function commandOf(action: string): Command {
  const command = commands.get(action) ?? createCommand();
  commands.set(action, command);
  return command;
}

const placeOf = ({ installationId, restoreEpoch }: api.WorkspaceHeads) => ({ installationId, restoreEpoch });

/**
 * Save edits, unless what they rest on is another by now, which `versions` says: of each member that is edited, the
 * version that its author began from.
 */
export const saveEdits = (action: string, edits: Pick<api.SaveRequest, "edits" | "versions">) =>
  commandOf(action).begin(api.saveDraft, ({ heads, requestId }) => ({
    ...{ ...placeOf(heads), requestId, draftSeq: heads.draftSeq, codeSeq: heads.codeSeq },
    ...edits,
  }));

/**
 * Change the settings as they were seen. If others are live by then, or the server was started again, it is refused, and
 * nothing is changed. `settings` has been read again by the time that a refusal is told.
 */
export async function changeSettings(
  action: string,
  { heads, ownerGeneration }: Pick<api.LiveSettings, "heads" | "ownerGeneration">,
  change: Pick<api.SettingsChangeRequest, "intent" | "changes">,
) {
  const settled = await commandOf(action).begin(api.changeSettings, ({ requestId }) => ({
    ...{ ...placeOf(heads), requestId, ownerGeneration, liveId: heads.liveId, ...change },
  }));
  if (settled?.state === "refused") {
    await settings.refresh();
  }
  return settled;
}

/** Start a run, unless `requireWanted` throws right before the request goes out, which is then refused with that. */
export const startRun = (action: string, start: api.StartRequest["start"], requireWanted?: () => void) =>
  commandOf(action).begin(api.requestRun, ({ heads, requestId }) => {
    requireWanted?.();
    return { ...placeOf(heads), requestId, start };
  });
