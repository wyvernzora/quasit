# @quasit/store-postgres

`openPostgres(connectionString, options?)` opens a [RunStore](../core/src/store/run.ts), a
[TriggerStore](../core/src/store/trigger.ts), a [LeaseStore](../core/src/store/lease.ts), a
[KeyValueStore](../core/src/store/key-value.ts) and, given a key, a
[SecretStore](../core/src/store/secret.ts) on a Postgres server. It uses `pg` and was tested
against Postgres 19.

```ts
import { createEngine } from '@quasit/core';
import { openPostgres } from '@quasit/store-postgres';

const db = await openPostgres(process.env.DATABASE_URL ?? '');
void db.lost.then(() => stop('lost the database lock'));
await db.runs.interruptUnfinished();
const engine = createEngine({ tasks, drivers, history: { store: db.runs, canRead } });
try {
  // Serve runs. Keep trigger state in db.triggers, leases in db.leases and entries in db.keyValues.
} finally {
  await engine.close();
  await db.close();
}
```

Treat the connection string as a secret. No error the stores throw contains it, nor the host,
user, database, statement or values that `pg` reports. Each failure is a `QuasitError` with a
fixed message: `invalid` for a duplicate run or an append to a run that is unknown, ended or
interrupted, and `unavailable` for anything the database or the connection did. A run ID, a failed run's ID, task
name, trigger ID, lease key, or key-value namespace, key, prefix or `after` that is not well-formed
Unicode or holds a NUL is refused with `invalid` before any query, because `pg` would send a lone
surrogate as U+FFFD, so that two IDs named one row, and Postgres refuses a NUL in text. A run's
commit that is not 40 or 64 lowercase hexadecimal characters is refused with `invalid` before any
query too. The original error is kept as `cause`, which can name the host,
user, database and values, so do not log causes where those must not appear.

## One server per database

`openPostgres` first opens one connection and takes a session-level advisory lock with
`pg_try_advisory_lock` on a fixed key. If another session holds it, the call rejects with
`unavailable` and opens nothing else. Marking unfinished runs as interrupted assumes that no other
writer exists, so run one Quasit server per database. Connect to Postgres directly or through a
pooler in session mode. A session-level advisory lock does not work through a pooler in
transaction mode, which hands each transaction whichever server connection is free, so two Quasit
servers can both obtain it. With the lock held, it checks that the database's encoding is UTF8,
because text in any other encoding cannot hold every string, and otherwise rejects with `invalid`
and `The database encoding is not UTF8`, releasing the lock and leaving nothing open. Then it
applies the schema on that connection and opens a `pg` Pool for the stores.

`lost` resolves if the lock connection ends or fails for any reason other than `close()`, for
example a server restart or a terminated session. The lock is gone and another server may take
it, so stop admitting work and exit when it resolves. It never rejects. `close()` ends the pool,
then releases the lock by ending its connection. It is idempotent and never resolves `lost`. It
waits until the socket of every connection has closed, which `pg` does not do for the pool's, and
gives them one second in all. A peer that has stopped answering, such as a relay that keeps the
TCP connection open but forwards nothing, keeps a socket open, so after that second `close()`
destroys every socket still open and settles, leaving none behind.

A server whose host dies or is cut off cannot close its connection, so the database keeps its
lock until it notices the dead peer. On the lock session it therefore sets `tcp_keepalives_idle`
to 30 seconds, `tcp_keepalives_interval` to 10 seconds, `tcp_keepalives_count` to 3 and
`tcp_user_timeout` to 60 seconds: the database probes the idle session after 30 seconds and drops
it after three unanswered probes, or once data it sent has gone unacknowledged for 60 seconds. The
lock of a dead server is released about a minute after it went silent, instead of the more than
two hours of the Linux defaults, and until then a replacement server is refused as above.
Postgres ignores these settings on a session that connects over a Unix-domain socket.

The lock connection itself uses TCP keep-alive after 10 seconds idle, followed by the 10 probes one
second apart that Node sets, so a live server notices a silent network partition and resolves
`lost` after about 20 seconds. A session that ends cleanly, as when the database restarts or the
session is terminated, is noticed at once. Until a silent loss is noticed, the stores still write
through the pool. If the database has released the lock sooner, as when it ended the session
during the partition, another server can take the lock and write too, for up to about those 20
seconds.

## Timeouts

| Option                | Default, ms | Effect                                                                          |
| --------------------- | ----------: | ------------------------------------------------------------------------------- |
| `connectionTimeoutMs` |       5,000 | How long to wait for a new connection                                           |
| `statementTimeoutMs`  |       5,000 | `statement_timeout` and `idle_in_transaction_session_timeout` for every session |

`secretKey`, 32 bytes, is the AES-256-GCM key of the secret store. Without it `secrets` is
undefined; see [Secrets](#secrets).

`pg`'s client-side `query_timeout` is one second longer than the statement timeout, so a server
that stops answering cannot hold a caller forever. The server's own timeout normally fires first.

Parameters in the connection string take precedence over what the store sets, because `pg` gives
them priority. So `statement_timeout` in the URL replaces the statement timeout, and `0` disables
it, while `query_timeout` replaces the client-side bound, and `0` there makes every query fail at
once.

A write that fails with the client-side timeout, or because its connection failed, may still be
applied by the database later: the statement was already sent, and the client giving up does not
cancel it. So a run or an event reported as failed may be present in history, and a trigger state
whose `set` failed may be stored after a newer `set` that succeeded, bringing back an older cursor.
A trigger source must therefore tolerate seeing items again.

## Schema

`applySchema(db)` creates six tables with idempotent statements: `quasit_runs` (run ID, task,
start time, outcome, end time, the `at` of the run's `ended` event and null until it has one, an
interrupted flag, an event count, the run's commit, null for a run
without one, a test flag, true for a test run and false otherwise, and the digest of the overlay
the run's tasks were read under, null for a run without one, the workflow's ID and name, null for a
run no workflow started, the run's origin, and the ID of the run whose failure it reports, each null
for a run without one), `quasit_run_events` (one row per
event, keyed by run ID and sequence number), `quasit_trigger_states` (one row per trigger ID),
`quasit_leases` (one row per lease key, with its expiry in milliseconds since the Unix epoch) and
`quasit_kv` (one row per namespace and key, with the value and an expiry in milliseconds since the
Unix epoch, null for an entry that never expires) and `quasit_secrets` (one row per secret name,
with the sealed value as `bytea` and the time of its last write in milliseconds since the Unix
epoch).
Events, trigger states and key-value values are stored as `JSON.stringify` text, not `jsonb`, which
would reject a NUL character inside a string, reorder keys and normalise numbers. JSON has no
negative zero, so `-0` reads back as `0`. There is no migration runner: a change that an
idempotent statement cannot make to an existing table will need one. Concurrent `applySchema` calls can fail, which the lock prevents.

`postgresRunStore(db)`, `postgresTriggerStore(db)`, `postgresLeaseStore(db, now?)`,
`postgresKeyValueStore(db, now?)`, `postgresSecretStore(db, key, now?)` and `applySchema(db)` take any `Queryable`,
such as a `pg` Pool or Client, for a host that manages its own connections. They take no lock and
set no timeouts.

## Behaviour

Every write is one statement. An append increments the run's event count and inserts the event
in the same statement, an `ended` event setting the outcome and the end time with them, only while the run has no outcome and is not interrupted, so a sealed run
rejects it atomically. The row lock that statement takes orders appends from every connection.
Within one store instance, appends to one run wait for the previous one, so calls that are not
awaited are stored in the order they were made. A failed append fails the appends queued behind
it, so the trace has no gap.

`interruptUnfinished()` marks every unfinished run in one `UPDATE`, so two instances calling it
at once each return a different set of runs. The run store that `openPostgres` returns sends that
`UPDATE` on the lock connection, not through the pool: once the lock session is gone, another
server may hold the lock and have runs in progress, so the call then fails with `unavailable` and
marks nothing, with the message `Lost the database lock` when the loss has been noticed.
`postgresRunStore(db)` sends it through `db`. For the same reason `openPostgres` also returns
`lockedKeyValues`, a second key-value store over the same entries whose statements all run on the
lock connection, for an entry that only the server holding the lock may write. Once the lock
session is gone, every call fails in the same way, and a write the session had already sent dies
with it, even one that a table lock was holding, so it never lands after another server has taken
the lock. A run without an outcome reads as `running` until
it is marked. `list()` yields summaries newest first, by start
time and then by run ID descending. The contract leaves the order open. `set` on the trigger store
replaces the whole state. Within one store instance, `set` calls for one trigger wait for the
previous one, so of calls that are not awaited the last one made is kept when none of them fails.
A failed `set` does not fail the ones queued behind it, since each of them replaces the whole state
anyway.

### Leases

The lease store follows the [LeaseStore](../core/README.md#leases) contract. It reads time only
from its `now`, which defaults to `Date.now()`, and sends it as a query parameter: it never calls
the database's `now()`. One server holds the database, so its clock is the only clock that sets
or compares an expiry, and a test can move it without waiting.

A claim is one statement. It reads the keys with their positions from one array parameter, keeps
each key's first position, filters out keys that an unexpired lease holds, takes the rest in order
up to the limit and upserts them with the new expiry. The conflict clause takes over a row only
when its lease has expired, so a claim never extends a lease it lost and, when another connection
won a key in the meantime, the claim loses that key instead of taking it too. The same statement
deletes the expired rows of every other key, so expired leases do not accumulate. Release is one
`DELETE`. An empty list sends no query.

Within one store instance, claims and releases run one at a time in the order they were made, so
a claim sees the result of the one before it and never wins fewer keys than it could have. A
failed call does not fail the ones queued behind it. One store per database is assumed, which the
advisory lock that `openPostgres` takes guarantees. Two stores on one database still never both win
a key, but their concurrent claims can win fewer keys than were free when they started, because a
rival took part of the selection, or fail with `unavailable`, because Postgres aborts one of two
claims whose keys or sweeps cross as a deadlock.

### Key-value entries

The key-value store follows the [KeyValueStore](../core/README.md#key-value-entries) contract. Like
the lease store, it reads time only from its `now`, which defaults to `Date.now()`, and sends it as
a query parameter, never calling the database's `now()`. An entry whose expiry is at or before that
time is left out of `get` and `list`. The arguments the contract refuses are refused with `invalid`
before any query is sent.

Within one store instance, operations run one at a time in the order they were made, and a read or
a sweep takes its time from `now` when its statement is sent, so a read never returns an entry that
had expired before it became visible. A failed operation does not fail the ones queued behind it.
The time-to-live of a `set` counts from the call, as in memory, even when the statement waits. Every
operation is one statement, so between two stores on one database the last `set` to commit wins.
A `set` upserts its row and, in the same statement, deletes every expired row of every namespace
except the one it writes, so expired entries do not accumulate even when nobody reads them. The
sweep runs after the upsert and skips rows that another statement has locked, so a `set` only ever
waits for its own key, before it holds any row, and concurrent sets that sweep each other's keys
cannot deadlock. A row the sweep skipped is removed by a later `set`.

`list` filters one namespace with `starts_with`, so the prefix is literal, and orders and compares
`after` with `COLLATE "C"`, which is code point order whatever the database's collation is. It
scans every row of the namespace; a namespace with very many keys will need an index that supports
a range scan.

### Secrets

The secret store follows the [SecretStore](../core/README.md#secrets) contract. Each value is
encrypted with AES-256-GCM from `node:crypto` under `secretKey`, with a fresh random 12-byte nonce
for every write and the secret's name as additional authenticated data, and stored as one `bytea`:
the nonce, the ciphertext and the 16-byte tag. A value moved under another name, a row that was
changed or cut short, and a value sealed with another key all fail the tag check, list as
`unreadable` and are undefined in `values()`; a later `set` of the name replaces it. `list()` opens
each value only to tell whether it is readable, and returns no value. The key is never stored. There is no key
rotation: after a change of key every value lists as `unreadable` until it is set again.

The encryption protects the values in the database, its dumps and its backups, which hold no value
in the clear. It does not protect them from whoever holds the key, nor from the process that
uses them. Like the lease store, it reads time only from its `now`. Each operation is one statement.

## Tests

Some tests need no server: the contract suites of all four stores and the
other store tests against PGlite, an embedded Postgres in WebAssembly, and the tests of the write
queues against a fake `Queryable`. PGlite is a development dependency only and never a store for
real data: it serves one session in single-user mode, runs with fsync off, and does not lock its
data directory, so a second instance can open and write the same files. Its `pg` adapter also
breaks a `pg` Pool after any failed query, so the tests use a `pg` Client.

The other tests need a real server. Set `QUASIT_TEST_DATABASE_URL` to an admin URL, and each test
file creates its own database with a random name and drops it afterwards. Without the variable
those tests fail before they connect to anything, and so does `corepack pnpm run check`. The URL
must name a host, a user and a database and have no query; its port defaults to 5432. Those four come
from the URL alone; what else the driver reads, such as `PGPASSWORD`, `PGOPTIONS`, `PGSSLMODE` or its
password file, it still reads.

The tests that launch the durable execution library, under `packages/server/test/durable/`, run as
a Vitest project of their own, `durable`, in as many processes as `vitest.config.mjs` allows, one for
now and at most four. Each process launches the library once, on a database it creates and drops, and
holds at most 6 sessions on it: 4 of the library's and 2 of its data source.

A run that is killed or fails can leave databases and login roles behind. So can a durable worker whose
database the server refuses to drop, which Vitest does not report. The name of each is one of four
beginnings, an underscore and 12 hexadecimal digits:

```sql
SELECT 'database' AS kind, datname AS name FROM pg_database
  WHERE datname ~ '^(quasit_(test|latin1)|planted_database)_[0-9a-f]{12}$'
UNION ALL SELECT 'role', rolname FROM pg_roles WHERE rolname ~ '^planted_user_[0-9a-f]{12}$';
```

Drop those that no other run is using, with `DROP DATABASE <name>` and then `DROP ROLE <name>`. Postgres
refuses to drop a database while anything is connected to it, and a role while it owns a database.

```sh
docker run -d --name quasit-pg-test -e POSTGRES_PASSWORD=<password> -p 127.0.0.1:55432:5432 postgres:19
QUASIT_TEST_DATABASE_URL=postgres://postgres:<password>@127.0.0.1:55432/postgres corepack pnpm run check
docker rm -f quasit-pg-test
```
