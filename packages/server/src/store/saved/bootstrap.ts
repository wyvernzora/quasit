import { randomUUID } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import { guarded } from "../failure.js";
import type { Queryable } from "../queryable.js";

/** The IDs of an installation and of what its two heads select. */
export interface Installation {
  readonly installationId: string;
  readonly draftSnapshotId: string;
  readonly live: {
    readonly activationId: string;
    readonly snapshotId: string;
    readonly settingsId: string;
    readonly validationId: string;
  };
}

/** Of a set without tasks and of settings without content, computed by whoever computes those of the others. */
export interface EmptyDigests {
  readonly membership: string;
  readonly settings: string;
}

/**
 * One row whatever is stored, in one statement, so that it never sees half of an initialization. The tables asked for
 * records are those that reference no other: an activation, a validation or a member always keeps its snapshot.
 */
const readHead = `SELECT head.installation_id AS "installationId", head.draft_snapshot AS "draftSnapshotId",
  live.id AS "activationId", live.snapshot_id AS "snapshotId", live.settings_id AS "settingsId",
  live.validation_id AS "validationId", EXISTS (
    SELECT 1 FROM quasit_snapshot UNION ALL SELECT 1 FROM quasit_settings_version
    UNION ALL SELECT 1 FROM quasit_task_version UNION ALL SELECT 1 FROM quasit_case_version
  ) AS "hasRecords"
FROM (SELECT 1) AS always
LEFT JOIN (quasit_workspace AS head JOIN quasit_activation AS live ON live.id = head.live_activation) ON true`;

type HeadRow = Installation["live"] & {
  readonly installationId: string | null;
  readonly draftSnapshotId: string;
  readonly hasRecords: boolean;
};

/**
 * The installation that is stored, or undefined if nothing ever was. Rejects if records are left without a head: what
 * was live cannot be told from them, and an empty start would hide them. Only reads.
 */
export async function openInstallation(db: Queryable): Promise<Installation | undefined> {
  const { rows } = await guarded(db.query(readHead));
  const { installationId, draftSnapshotId, hasRecords, ...live } = rows[0] as HeadRow;
  if (installationId !== null) {
    return { installationId, draftSnapshotId, live };
  }
  if (hasRecords) {
    throw new QuasitError(codes.invalid, "The saved installation is damaged: it has records and no head");
  }
  return undefined;
}

const raiseOwner = "UPDATE quasit_workspace SET owner_generation = owner_generation + 1";

/**
 * Tell that another server has the installation from now on, in a transaction of the session that holds its lock. What
 * an earlier one left under way is told from what this one does by that.
 */
export async function takeInstallation(session: Queryable) {
  await guarded(session.query(raiseOwner));
}

/** The head and all that `readHead` asks for records. The mode keeps out whoever writes them, and lets reads through. */
const lockRecords = `LOCK TABLE quasit_workspace, quasit_snapshot, quasit_settings_version, quasit_task_version,
  quasit_case_version IN EXCLUSIVE MODE`;

/**
 * Start an installation without tasks, whose empty set is both the draft and live. `session` is one connection inside
 * a read committed transaction of the caller, which commits, or rolls all back if this rejects. Rejects if anything is
 * stored.
 */
export async function initializeInstallation(session: Queryable, digests: EmptyDigests): Promise<Installation> {
  await refuseOldView(session);
  // Waits for another start or a writer of records, whose commit the next read then shows, and none can write until this
  // transaction ends. Postgres refuses the lock outside a transaction.
  await guarded(session.query(lockRecords));
  if (await openInstallation(session)) {
    throw new QuasitError(codes.invalid, "The installation is already initialized");
  }
  const live = {
    activationId: randomUUID(),
    snapshotId: randomUUID(),
    settingsId: randomUUID(),
    validationId: randomUUID(),
  };
  const installation = { installationId: randomUUID(), draftSnapshotId: live.snapshotId, live };
  await guarded(insertEmpty(session, installation, digests));
  return installation;
}

/** At a stricter level a transaction that has read before keeps its view, which can lack records that are there now. */
async function refuseOldView(session: Queryable) {
  const { rows } = await guarded(session.query("SELECT current_setting('transaction_isolation') AS isolation"));
  if ((rows[0] as { isolation: string }).isolation !== "read committed") {
    throw new QuasitError(codes.invalid, "An installation is initialized in a read committed transaction only");
  }
}

async function insertEmpty(
  session: Queryable,
  { installationId, draftSnapshotId, live }: Installation,
  digests: EmptyDigests,
) {
  const { activationId, snapshotId, settingsId, validationId } = live;
  await session.query("INSERT INTO quasit_snapshot (id, membership_digest) VALUES ($1, $2)", [
    snapshotId,
    digests.membership,
  ]);
  await session.query("INSERT INTO quasit_settings_version (id, policy, digest) VALUES ($1, '', $2)", [
    settingsId,
    digests.settings,
  ]);
  // Nothing is in the set, so there was nothing to check and there is no evidence.
  await session.query(
    "INSERT INTO quasit_validation (id, snapshot_id, settings_id, scope, evidence) VALUES ($1, $2, $3, 'full', '')",
    [validationId, snapshotId, settingsId],
  );
  await session.query(
    "INSERT INTO quasit_activation (id, snapshot_id, settings_id, validation_id, cause) VALUES ($1, $2, $3, $4, 'start')",
    [activationId, snapshotId, settingsId, validationId],
  );
  await session.query(
    "INSERT INTO quasit_workspace (installation_id, draft_snapshot, live_activation) VALUES ($1, $2, $3)",
    [installationId, draftSnapshotId, activationId],
  );
}
