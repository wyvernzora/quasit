import { guarded } from "../../store/failure.js";
import type { Queryable } from "../../store/queryable.js";

export interface Look {
  /** The workflows of which no row is left. */
  readonly gone: readonly string[];
  /** The `table.column`s that are unknown here or missing there. While there are any, nothing is proven gone. */
  readonly undecided: readonly string[];
}

/**
 * The tables and columns of the library's schema as release 5.9.0 makes them. A release that adds one is read before
 * the name is added here: a column by which a row belongs to a workflow goes to `workflowColumns`.
 */
const knownColumns = {
  application_versions: "version_id version_name version_timestamp created_at application_name",
  dbos_migrations: "version",
  dbos_transaction_completion_migrations: "version",
  durable_object_state: "application_name object_name object_id key value serialization updated_at",
  event_dispatch_kv: "service_name workflow_fn_name key value update_seq update_time",
  external_objects: "object_key store_id workflow_uuid created_at",
  notifications: `message_uuid destination_uuid topic message created_at_epoch_ms serialization consumed
    consumed_by_function_id`,
  operation_outputs: `workflow_uuid function_id function_name output error child_workflow_id started_at_epoch_ms
    completed_at_epoch_ms serialization application_name retention_timestamp`,
  queues: `queue_id name concurrency worker_concurrency rate_limit_max rate_limit_period_sec priority_enabled
    partition_queue polling_interval_sec created_at updated_at application_name partition_concurrency
    partition_worker_concurrency partition_rate_limit_max partition_rate_limit_period_sec`,
  streams: "workflow_uuid key value offset function_id serialization",
  transaction_completion: "workflow_id function_num output error created_at",
  workflow_events: "workflow_uuid key value serialization",
  workflow_events_history: "workflow_uuid function_id key value serialization",
  workflow_input: "workflow_uuid inputs retention_timestamp",
  workflow_output: "workflow_uuid output error retention_timestamp",
  workflow_schedules: `schedule_id schedule_name workflow_name workflow_class_name schedule status context last_fired_at
    automatic_backfill cron_timezone queue_name application_name object_name object_id queue_partition_key`,
  workflow_status: `workflow_uuid status name authenticated_user assumed_role authenticated_roles request output error
    executor_id created_at updated_at application_version application_id class_name config_name recovery_attempts
    queue_name workflow_timeout_ms workflow_deadline_epoch_ms inputs started_at_epoch_ms deduplication_id priority
    queue_partition_key forked_from owner_xid parent_workflow_id serialization delay_until_epoch_ms was_forked_from
    rate_limited completed_at attributes schedule_name debounce_deadline_epoch_ms is_debounced application_name
    creator_xid suspend_key archive_pending result_waiter_ids object_name object_id`,
};

/** An earlier release made these, and nothing writes to them now. A database that is newer has neither. */
const earlierTables = ["dbos_transaction_completion_migrations", "transaction_completion"];

/** Any other column that holds the ID of a workflow is in a row of another one, such as its parent or its child. */
const workflowColumns = ["workflow_uuid", "workflow_id", "destination_uuid"];

const known = Object.entries(knownColumns).flatMap(([table, columns]) =>
  columns.split(/\s+/).map(column => ({ table, column, place: `${table}.${column}` })),
);

const knownPlaces = new Set(known.map(({ place }) => place));

/** Every column of whatever holds rows in the library's schema. Unlike `information_schema`, it hides none. */
const selectPlaces = `SELECT format('%s.%s', holder.relname, attname) AS place
FROM pg_attribute JOIN pg_class AS holder ON holder.oid = attrelid
WHERE relnamespace = 'dbos'::regnamespace AND relkind IN ('r', 'p', 'f', 'm') AND attnum > 0 AND NOT attisdropped`;

/** One statement for all of the places found, so that the tables are seen as they were at one moment. */
const selectLeft = (found: ReadonlySet<string>) =>
  known
    .filter(({ column, place }) => workflowColumns.includes(column) && found.has(place))
    .map(({ table, column }) => `SELECT ${column} AS id FROM dbos.${table} WHERE ${column} = ANY($1::text[])`)
    .join(" UNION ");

/**
 * Look which of the workflows have no row left in any table of the library, with or without their status row. It sees
 * what was committed before, so nothing of a transaction that is still open. The session is in a transaction.
 */
export async function lookForRows(session: Queryable, ids: readonly string[]): Promise<Look> {
  // A policy that hides rows from this role then fails the look, and no hidden row passes for one that is gone.
  await guarded(session.query("SET LOCAL row_security = off"));
  const found = await foundPlaces(session);
  const undecided = undecidedPlaces(found);
  if (undecided.length > 0) {
    return { gone: [], undecided };
  }
  const { rows } = await guarded(session.query(selectLeft(found), [ids]));
  const left = new Set((rows as { id: string }[]).map(({ id }) => id));
  return { gone: ids.filter(id => !left.has(id)), undecided };
}

async function foundPlaces(session: Queryable): Promise<ReadonlySet<string>> {
  const { rows } = await guarded(session.query(selectPlaces));
  return new Set((rows as { place: string }[]).map(({ place }) => place));
}

function undecidedPlaces(found: ReadonlySet<string>) {
  const unknown = [...found].filter(place => !knownPlaces.has(place));
  const missing = known.filter(({ table, place }) => !earlierTables.includes(table) && !found.has(place));
  return [...unknown, ...missing.map(({ place }) => place)].sort();
}
