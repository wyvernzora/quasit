import type { Context, Hono } from "hono";

import type { LookupReceipt } from "@quasit/api/internal";
import { codes, QuasitError } from "@quasit/core";

import { settledOutcome as settledDismissal } from "../../runs/notices/dismissal/outcome.js";
import { settledOutcome as settledChange } from "../../saved/activate/selection.js";
import { recordedPoll } from "../../saved/polls/command/result.js";
import { settledOutcome as settledChoice } from "../../saved/polls/choice/outcome.js";
import { settledOutcome as settledPublication } from "../../saved/publish/select.js";
import { settledOutcome as settledOpening } from "../../saved/review/open.js";
import { settledOutcome as settledSave } from "../../saved/save/selection.js";
import { settledOutcome as settledStart } from "../../saved/start/request.js";
import { headsAndCheck } from "../../store/saved/draft/check.js";
import { readHeads } from "../../store/saved/draft/heads.js";
import { type FoundCommand, lookUpCommand, type SentCommand } from "../../store/saved/receipts/store.js";
import type { Asking } from "../guard.js";

import { told as toldPublication } from "./activations.js";
import { allowed, answer, refuse, wireHeads } from "./answer.js";
import { mayChoose, toldChoice } from "./cursor.js";
import { failures } from "./failures.js";
import { toldDismissal } from "./notices.js";
import { begunPoll } from "./polls.js";
import { bodyOf } from "./request.js";
import { toldOpening } from "./reviews.js";
import { toldStart } from "./runs.js";
import { told as toldSave } from "./saves.js";
import type { Right, SavedServices } from "./services.js";
import { told as toldChange } from "./settings.js";

type Recorded = Extract<FoundCommand, { readonly operation: string }>;

interface Operation {
  /** The right to what the command did, which its sender can have lost since. */
  readonly right: (services: SavedServices) => Right;
  /** As the operation answers a command that it has carried out already. */
  readonly tell: (c: Context, services: SavedServices, sent: SentCommand, recorded: Recorded) => Promise<Response>;
}

const publication: Operation = {
  right: ({ reviewing }) => reviewing.mayPublish,
  tell: async (c, { saving: { reads } }, { requestId }, recorded) =>
    toldPublication(c, settledPublication(requestId, { ...recorded, heads: await readHeads(reads) })),
};

const settingsChange: Operation = {
  right: ({ operating }) => operating.mayOperate,
  tell: async (c, { saving: { reads } }, sent, recorded) =>
    toldChange(c, settledChange(sent, await readHeads(reads), recorded)),
};

const dismissal: Operation = {
  right:
    ({ mayRead, operating }) =>
    async (...asked) =>
      (await mayRead(...asked)) && operating.mayOperate(...asked),
  tell: async (c, { saving: { reads } }, { requestId }, recorded) =>
    toldDismissal(c, settledDismissal(requestId, { ...recorded, heads: await readHeads(reads) })),
};

const start: Operation = {
  right: ({ mayStart }) => mayStart,
  tell: async (c, { saving: { reads } }, { requestId }, recorded) =>
    toldStart(c, settledStart(requestId, recorded), wireHeads(await readHeads(reads))),
};

const poll: Operation = {
  right: ({ mayStart }) => mayStart,
  tell: async (c, services, { requestId }, recorded) =>
    answer(c, await begunPoll(services, requestId, await recordedPoll(services.saving.reads, recorded))),
};

const cursorChoice: Operation = {
  right: mayChoose,
  tell: async (c, { saving: { reads } }, { requestId }, recorded) =>
    toldChoice(c, settledChoice(requestId, { ...recorded, heads: await readHeads(reads) })),
};

/** By the name that the receipts have for each. A result is read by the operation that made it and by nothing else. */
const operations: ReadonlyMap<string, Operation> = new Map<string, Operation>([
  [
    "save",
    {
      right: ({ saving }) => saving.maySave,
      tell: async (c, { saving: { reads } }, sent, recorded) =>
        toldSave(c, settledSave(sent, await headsAndCheck(reads), recorded)),
    },
  ],
  ["start", start],
  ["poll", poll],
  [
    "review",
    {
      right: ({ reviewing }) => reviewing.mayPublish,
      tell: async (c, { saving: { reads } }, sent, recorded) =>
        toldOpening(c, await settledOpening(reads, sent, recorded)),
    },
  ],
  ["publication", publication],
  ["rollback", publication],
  ["operate", settingsChange],
  ["dismiss", dismissal],
  ["cursor", cursorChoice],
]);

/** Whether the principal has the right to any of the operations. Of which one a command is, only its receipt says. */
const mayLookUp =
  (services: SavedServices): Right =>
  async (...asked) => {
    for (const { right } of operations.values()) {
      if (await right(services)(...asked)) {
        return true;
      }
    }
    return false;
  };

async function tellRecorded(c: Context<Asking>, services: SavedServices, sent: SentCommand, recorded: Recorded) {
  const operation = operations.get(recorded.operation);
  if (!operation) {
    throw new QuasitError(codes.internal, "A receipt is of an operation that the lookup does not know");
  }
  const isAllowed = () => operation.right(services)(services.saving.reads, c.var.principal);
  if (!(await isAllowed())) {
    return refuse(c, failures.unauthorized);
  }
  const answered = await operation.tell(c, services, sent, recorded);
  return (await isAllowed()) ? answered : refuse(c, failures.unauthorized);
}

const lookup = bodyOf<LookupReceipt>("LookupReceipt");

export function receiptRoutes(app: Hono<Asking>, services: SavedServices): [string, string] {
  const path = "/v2/receipts/lookup";
  const { reader, saving } = services;
  app.post(path, allowed(services, mayLookUp(services)), async c => {
    const { requestId } = await lookup(reader, c);
    const { restoreEpoch } = await readHeads(saving.reads);
    const sent = { restoreEpoch, requestId, principal: c.var.principal };
    const found = await lookUpCommand(saving.reads, saving.receiptKey, sent);
    switch (found.status) {
      case "unseen":
        return answer(c, { state: found.status, requestId });
      case "expired":
      case "invalid":
        return refuse(c, failures[found.status]);
      default:
        return tellRecorded(c, services, sent, found);
    }
  });
  return [path, "POST"];
}
