# Replacing n8n with Quasit

**Goal** — Run every workflow that n8n runs today as code in Quasit, then retire n8n.
The [design](DESIGN.md) describes each mechanism. This file orders the work and states
the evidence that ends each phase.

Each phase exists because a workflow that runs in n8n today needs it. Port one real
workflow at the end of a phase before starting the next. The port exposes constraints
that the next phase has to respect.

## Starting point

The engine, both drivers, the filesystem catalog, HTTP and MCP connections and the
server exist. `quasit serve` holds one engine for a workspace, starts runs from triggers
and a loopback HTTP API, and keeps run history and trigger state in Postgres, or in
memory for a dry run. Calls and inference sessions wait for capacity, a task can handle a
failed call, workflows can claim work under leases and keep metadata in a key-value store, and a
binding can pin part of a tool's input. The [ticket example](../examples/tickets)
runs a TypeScript parent and an inference child from `tasks/` through the server's API in its
tests. The earlier approach of keeping n8n and replacing only its agent node was set aside. Its
[wire implementation](https://github.com/wyvernzora/quasit/tree/archive/wire-v1) is kept on the
archive branch for a later revisit.

## 1. Call external systems

- Add `quasit run <task>` to invoke any workspace task with JSON input. Grant the tools
  that a workspace manifest requests. The manifest is the reviewed request. The CLI
  stands in for the server until phase 2 and gets no other new command.
- Load [connections](DESIGN.md#3-connections) from the workspace. Build the HTTP
  connection with a base URL and a secret the server keeps. Build the MCP
  connection on the official SDK with live tool listing.
- Wrap an MCP result that has no output schema in an object. Mount every published tool
  under its connection's name.
- Add the [foreign validation tier](DESIGN.md#schema-validation) for connection
  contracts. Keep the strict subset for authored contracts.
- Port a structured decision: an inference task with read-only MCP tools and a
  TypeScript parent that reads over HTTP. Run it by hand against the real services
  through a port-forward with the write tools withheld, as in the
  [Replay](#migrate-one-workflow-at-a-time) stage. Writes wait for the Canary stage.

**Exit test** — The ported workflow runs from the CLI and its trace shows the model
turns, the MCP call and each HTTP request. No secret appears in any captured input.
A server schema that uses `$ref` or `anyOf` loads. An authored schema that uses them
still fails before execution. An unreachable server fails the run with a traced error.

**Status** — Passed with writes withheld: a download triage workflow, a TypeScript parent
that fans out to an inference task, ran from the CLI against the real services. Its trace
shows the parent, one HTTP request, the MCP calls and both inference calls with their
usage. The connections carried a credential, and its value appears nowhere in the run's
history. With one server unreachable the run failed as `unavailable` and left a trace,
and an authored schema using `$ref` or `anyOf` failed before the task ran. The real
servers publish schemas without `$ref` or `anyOf`, so that clause of the exit test rests
on the tests that run an in-process MCP server, not on the live run.

## 2. Run without a person

No workflow can leave n8n before this phase. Nothing else starts a run unattended.

- Add `quasit serve`. It loads the workspace and connections, admits concurrent runs and
  drains on shutdown. Package it as a container with separate persistent storage for
  provider credentials.
- Decide where a workspace states its [run limits](DESIGN.md#open-questions) and let the
  server raise the engine's defaults from there. The defaults do not fit a long agent run
  or a wide fan-out, and a manifest can only lower them.
- Add an HTTP API that starts a run with JSON input and reads runs and their traces.
  Bind it to loopback until [access](DESIGN.md#open-questions) is decided.
- Implement the [trigger source](DESIGN.md#5-triggers) contract. Build the `schedule`
  source on an established cron library. Support task-backed sources that are polled on
  an interval.
- Start one run per poll that returns items and no run for an empty poll. Skip a tick
  while the previous run from the same trigger is active. Store each cursor.
- Invoke the configured failure task when a run or a poll fails.
- Review PGlite. Then add Postgres adapters for run history and trigger state, and run
  the existing store contract tests against them.
- Remove the CLI package and the filesystem run store. Move the ticket example's
  end-to-end test to the server.
- Export run outcomes and the inference driver's counters as metrics. Keep credentials, payloads
  and item identifiers out of them.
- Port a polled workflow and its failure notification.

**Exit test** — A scheduled workflow and a polled workflow run unattended. Empty polls
leave no run. A run that outlasts its interval causes skipped ticks and no second run.
Killing the server during a run marks it interrupted after restart, and the source
redelivers the item. One failed run produces one notification. A restart preserves
provider sign-in, cursors and history. The ticket example runs through the API and its
trace reads back with no CLI installed.

**Status** — Passed with writes withheld. The server ran from its container image with a
read-only root, run history and trigger state in Postgres 19, against the real services.
A scheduled workflow and a polled download triage workflow, a TypeScript parent that calls
an inference task, ran unattended, and their traces read back through the API. Ten empty
polls left no run. With a five-second interval and a run of about thirteen seconds, the
ticks in between were skipped and no second run started. A server killed during a run left
that run interrupted after the restart and sent one notification. The source then returned
the same item, which ran to the end. The restart kept the provider sign-in, the trigger's
cursor and the earlier runs, and a second server on the same database was refused. The
metrics matched the runs and polls and held no item or run identifier. One notification
for a failed run, and the ticket example through the API with no CLI installed, rest on
the test suite and not on the live run.

## 3. Let capacity wait

Do this before porting the first workflow that fans out.

- Make `maxConcurrency` the number of calls one invocation may have in flight, and queue
  calls beyond it in the engine. Queue inference sessions the same way across runs. A
  queued call holds no slot and waits within its caller's deadline. Start a task's timeout
  again once its driver has opened it.
- Let a TypeScript task catch a failed call with `try`/`catch`, `.catch()` or
  `Promise.allSettled()`. An uncaught failure still fails the task with the call's code.
- Return a failed call to the model in an inference task, and let a host tool report an
  error text with `ToolError`.
- Add `lease/claim` and `lease/release` as host tools over a lease store, in memory and in
  Postgres.

**Exit test** — `Promise.all()` over fifty children completes with at most the limit in
flight. Children of a full fan-out can still make their own calls. A call still queued
at the deadline fails with a timeout and holds no slot. Cancelling a run empties its
queue. Inference tasks that saturate the session pool with waiting parents time out
and release every session. A parent returns the results of the children that succeeded
and the code of the one that failed. An inference task reads a tool's reported error and
still submits. A poll never delivers an item whose lease an earlier run still holds, and
an item is delivered again after its lease is released or expires.

**Status** — Passed with writes withheld. The server ran from its container image with
leases, run history and trigger state in Postgres 19, against the real services, with four
inference sessions. A source polled every twenty seconds with `overlap: true` claimed
series by key, at most seven a poll, each lease lasting 150 seconds. A TypeScript workflow
gave each claimed series to a read-only inference child. Two runs were in flight at once
and shared no key, and no key was delivered again while its lease lasted. Four sessions
were open with up to three requests waiting, a ninth call waited in the engine for a slot,
and nothing failed with `busy`. A key released through `lease/release` was delivered at the
next poll. A server killed during a run left that run's six leases in the database. Later
polls passed over them, and they were delivered again once they had expired. Every run
that finished caught a child that threw and a tool call that failed, and still succeeded.
In each, an inference child read the tool's reported error and still submitted. A fan-out
of fifty, a call still queued at its deadline, cancelling a run with queued calls and a
session pool saturated by waiting parents rest on the test suite and not on the live run.

## 4. Keep runtime metadata

- Let a binding [pin part of a tool's input](DESIGN.md#tools-and-contracts) with `with`.
  The caller sees the tool without the pinned properties and cannot send them, and the
  engine checks the values against the tool's schema before anything runs.
- Add the builtin [key-value store](DESIGN.md#key-value-store) as the host tools `kv/get`,
  `kv/set` with an optional time-to-live, `kv/delete` and `kv/list` by prefix, in memory and
  in Postgres. Refuse any binding of them that does not pin its namespace.
- Port the workflows that keep cooldown timestamps, dedupe markers and notes in n8n
  data tables, including the agent tools that read and write notes.

**Exit test** — A key with a time-to-live is gone after it expires. A binding cannot read
another namespace. An agent saves a note and lists notes by identifier through granted
tools only. The store offers no operation that can serve as a lock, since exclusion is what
[leases](DESIGN.md#leases) are for.

**Status** — Passed with writes withheld. The server ran from its container image with
key-value entries in Postgres 19, against the real services. A key set with a six-second
time-to-live was found, then gone from `kv/get` and `kv/list`, and the next `kv/set` removed
its row. A binding pinned to one namespace saw nothing of a key written through another, and
three calls that named a namespace were refused as `invalid`. An inference task saved notes
and listed them by identifier through pinned tools, and a call in which the model sent a
namespace was refused before it reached the store. Entries were unchanged across a restart.
A read-only port of the series maintenance workflow kept its per-series notes and
last-evaluated records in two namespaces. With every candidate series recorded, its rotation
chose the due ones in the order the n8n workflow uses, to the millisecond. After a run
evaluated three series, refreshed the notes of one and recorded all three, the same
selection was empty. In the port the TypeScript parent reads the notes and saves them around
the evaluation, and the model has no notes tool. Pins on connection tools and on tasks, the
bounds of the key-value tools and the refusal of a binding without a namespace rest on the
test suite and not on the live run.

## 5. Version the workspace with git

- Add a catalog that reads tasks from the object store at a commit. Record the commit's
  full object name on every run.
- Give the server a deployed commit of its own. Move it forward only through a manual pull
  that refuses anything but a fast-forward. The server never fetches.
- Mount [external tasks](DESIGN.md#external-tasks) from a submodule subdirectory under a
  namespace. Confine a bundle's tasks to that namespace plus the tools the workspace
  grants.

**Exit test** — A run that starts before a pull finishes on its original commit. After
`main` moves, an old run still resolves its source at the recorded hash. A rewritten
`main` is refused and reported. A submodule bump changes the mounted tasks only after
the pull. A bundle task that requests a tool outside its namespace and its grants is
refused when the workspace is loaded.

**Status** — Passed. The server ran from its container image beside a git-sync sidecar,
with run history in Postgres 19, over throwaway repositories whose workspace mounts a bundle
through a submodule. No real service was involved. A run held in flight across a pull
finished on its own commit, its child task included, and the next run recorded the new
commit. Through a run of the old commit, the server returned that commit's manifest and
implementation for a task the new commit changed, for one it deleted and for a mounted one.
A rewritten branch was refused as `not_fast_forward`, logged and reported to the failure
task, and a restart went on running the deployed commit. A submodule bump changed nothing,
across a restart too, until the pull. A bundle task bound to a tool outside its namespace
was refused when the candidate was loaded, and accepted once the workspace granted the tool.
A commit that changed `quasit.yaml` restarted the server, which finished a run in flight,
exited with status 0 and came back on the new commit. Each pull answered in under a third of
a second.

Three limits showed. The sidecar must run with its garbage collection off: with the default,
the rewritten branch cost its store the deployed commit, so the pull was refused as
`rejected` and the next start failed. A rewritten bundle history is not survived, because
the sidecar keeps a submodule's store only with the commit synced last: the server could not
start again on its deployed commit until that record was reset by hand. And the pull does
not bind a candidate's tools, so a binding that can only fail is found by its run.

## 6. Add authoring operations

Every authoring operation is an operation of the server over a set of files, so the
command-line client added here and the [editor](#10-edit-in-the-browser) added later call
the same endpoints and hold no logic of their own. Tasks keep the two files, `task.yaml`
beside `task.ts` or `task.md`, and their types are generated from the manifest.

- Add a `workflows/` root beside `tasks/`, in one namespace with it. Only a task under
  `workflows/` may declare triggers. A task may keep saved cases in a `cases/` directory.
- Let the operations below accept an overlay: files that replace, add to or delete from
  what the server reads. The server accepts an overlay only when the operator opts in.
- List everything a workspace can call, its tasks, host tools and connection tools, with
  their contracts. Read the contracts of connection tools live.
- Check a workspace: validate the manifests, bind every tool grant, generate each task's
  input, output and tool types and type-check every `task.ts`. Answer with the position of
  each problem. Report a connection that cannot be reached and leave its grants unverified.
- Add [test runs](DESIGN.md#trying-a-workflow). A call to any target, a task included, is
  pinned when a recorded call has its target and exactly its input, and mocked when the
  request gives a fixed answer for any input. Otherwise a task call runs, and a host or
  connection call is live when the request names its target and refused if not. A test
  run has lease and key-value state of its own and sends no failure notification.
- Add cases. A case is a file in the task's `cases/` directory that holds the input, the
  live targets, the pins, the mocks and the expected output. Save one from a trace and
  replay it as a regression test.
- Add a thin command-line client for all of the above.

**Exit test** — A model with a checkout, the client and a development server ports one
existing workflow unaided. No write reaches a live service while it works. A wrong
argument shape is reported with its position. The finished workflow has a saved case that
passes with every call pinned and every service unreachable.

**Status** — Passed with writes withheld. A model given a checkout, the client and a
development server ported a polling adoption workflow without reading the server's source:
a trigger source that filters and claims its items in one lease call, an inference task and
the workflow that acts on its answer. Every run was a test run, and the only live calls
were reads of the real services and the test runs' own leases. A value of the wrong type
was reported by the check with its file, line and column. Seven saved cases pass with
every call pinned or mocked and every connection unreachable. Two things rest on less than
the exit test asks. The trigger never fired, because a check under an overlay verifies
only a trigger's shape, not that its source exists or fits the workflow. The path that
writes was only ever answered from fixed data, so how the real services answer a write is
not shown.

## 7. View runs in the browser

- Add a read-only run viewer over the server's
  [run API](../packages/server/README.md#http-api). Show each run's trace beside the
  source it executed, and the mode of each call in a test run's trace.

**Exit test** — After the deployed commit has moved on, an old run's trace opens beside
the source of its tasks at the run's commit. Viewing a run makes no tool or model call.

**Status** — Passed. A server ran a failing task and a test run with a real model request
at one commit, and was then pulled to a newer commit that changed the files of both. Opened
in the page afterwards, each old run showed its tasks' files as they were at its own
commit, for a task call, a model call and a tool call made from a task, and the test run's
trace named each answered call as mocked. A run made after the pull showed the new files.
Every request the page sent while viewing was a `GET`, counted through a proxy in front of
the server, and the server's run counters, its inference counters and its list of runs
were the same before and after. One thing rests on less than a deployment would ask: the
history was kept in memory by one server process, so reading an old run after a restart,
from a database, was not part of the test.

## 8. Keep deployment settings on the server

The repository keeps what needs versions, the tasks. What a deployment runs and reaches is
operations: it changes on its own schedule, and pausing a trigger should not take a commit.
The server keeps it as [deployment settings](DESIGN.md#deployment-settings).

- Add a settings store, in memory and in Postgres, and an API that reads and changes
  workflows, connections and server settings. A setting holds the name of a secret the
  server keeps, never the secret.
- Make a [workflow](DESIGN.md#workflows) a setting: an ID the server assigns, a name, the
  task it starts, exactly one trigger, fixed input and whether it is enabled. Give the task
  the trigger's items together with the fixed input. Remove `triggers` from the manifest and
  the `workflows/` root.
- Record the workflow on each run it starts, and list runs by workflow.
- Move the connections out of `connections.yaml`. Apply a change without a restart, and let
  a run in flight keep the connections it started with.
- Move the settings of `quasit.yaml` the same way.
- Check each setting that names a task, other than a disabled workflow, against the deployed tasks when it is set and
  whenever the deployed commit moves. Refuse a commit that would break an enabled workflow
  or the failure task, and refuse to delete a connection that deployed tasks bind.
- [Keep the server up](DESIGN.md#architecture) whatever the settings and the workspace hold.
  Leave out a workflow, a connection, a server setting or a workspace that cannot be used,
  list it with the settings as a problem, and use it again once it is fixed. Fail start-up
  only for a wrong option or for a database, repository or port that cannot be opened.
- Let the client export the settings to a file and apply a file. Let a server started with
  `--memory` read one at start-up.
- List the workflows in the page, with a switch for each.

**Exit test** — A workflow is paused, resumed and given another interval with no commit and
no restart, and starts no run while it is paused. A renamed workflow keeps its cursor and
its runs. Two workflows start one task with different fixed input, and each run names its
workflow. A workflow whose fixed input the task's schema rejects is refused when it is set.
A commit that deletes a task an enabled workflow starts is refused at the pull. A connection
added through the API is called by the next run, and a run in flight finishes on the
connections it started with. No setting holds a secret, and no answer returns one. A server whose settings hold a
workflow on a task that does not exist and a connection whose secret is not set,
and whose workspace holds a task file that does not parse, starts, lists each as a problem
and runs what it can. Settings exported from one
server and applied to an empty one start the same workflows. The deployed commit holds no
trigger, connection or server setting.

**Status** — Passed. The server ran from its container image with a read-only root, with
settings, run history and trigger state in Postgres 19, over throwaway repositories and
stub services. No real service was involved. A polled workflow was disabled, enabled and
moved from a two-second to a six-second interval through the API. It started no run in the
23 seconds it was disabled, the container was never restarted and the deployed commit did
not move. Renamed, it kept its timer and its cursor: 32 runs received 32 consecutive items,
each once, and the runs from before and after the rename are listed under its ID. Two
workflows started one task with different fixed input, and each run showed that input
beside the trigger's items and named its workflow. A fixed input that the task's schema
rejects was refused with its path, and nothing was stored. A pull of a commit that deletes
the task of an enabled workflow was refused as `rejected` while the workflow went on
running, and was accepted once the workflow was disabled. A connection added through the
API was called by the next run. A run that was waiting between two calls when the address
of its connection changed made its second call to the old address, and the next run called
the new one. The secret, a made-up value, appeared in no settings answer, export, trace,
log or database dump, where the same search found a marker string. A server whose settings
held a workflow on a missing task and a connection with an unset variable started, listed
both and ran the workflow that fit. On a commit with a task file that does not parse it
started as well, listed the workspace first and ran nothing, since such a workspace has no
tasks, and a pull of the repaired commit brought the working workflow back with no restart.
That state was arranged by moving the ref and clearing the deployed commit while the server
was stopped, because a write refuses to create it. Settings exported from the first server
and applied to an empty one gave the same workflows by ID, and each enabled one started
runs there. The deployed commits held task files only. A pull no longer restarts the server
for any change, so the restart that the status of phase 5 records no longer happens.

## 9. Publish from the server

A change to the tasks goes live through an action on the server, not through a merge
elsewhere followed by a pull. Git stays the store of history, and every run still pins a
commit. [Publishing](DESIGN.md#publishing) carries the design.

- Keep one draft on the server: the deployed commit it was made on and a set of changed
  task files.
- Publish as a server action. Run the full check on the draft, types included, write it as
  one commit on top of the deployed commit and deploy that commit as a pull does.
- Move a draft made on an older commit forward when none of its files has changed since.
  Refuse it otherwise, naming the files.
- Add `publish` to the client. It pushes a checkout's changes in the publish itself, over a
  clean draft.
- Keep the pull for commits made elsewhere, such as the bump of a mounted bundle.

**Exit test** — A publish adds exactly one commit and deploys it. A draft that fails the
check, a type error included, is refused and changes nothing. A draft whose files changed
under it is refused, and one whose files did not is published on the newer commit. A run
started before a publish finishes on its original commit. An old run's source still reads
at its commit after later publishes.

**Status** — Passed. The server ran from its container image with a read-only root, with
`--publish` on a repository it could write and drafts and run history in Postgres 19, over
a throwaway repository of TypeScript tasks. No real service was involved. A draft that
changed a task, added one and deleted one was published as exactly one commit on the
deployed commit, with the draft's paths as its whole difference, the publisher of the
settings as author and committer and no signature. The server ran it at once with no
restart, left the repository's working tree and index as they were, and ran it again after
a restart on the same database. A manifest that does not parse, a type error and a call to
a task that does not exist were each refused with the file and the position, and the
branch, the deployed commit, the stored draft and what ran stayed as they were, with no
object left behind. Of two drafts made on one commit over the same file, the second was
refused after the first was published, naming exactly that file, and was published once a
write had moved it onto the deployed commit. Two drafts over different files were both
published, the second on the first one's commit with both changes in its tree, and so was a
draft made before a commit that a pull deployed. A run that was waiting when a publish
changed its task and the task it calls finished on its original commit with the old text of
both, the call it made after the publish included, and the next run used the new text. The
source of a run from before any publish still read at its commit after seven publishes, and
after one more that deleted the task. The client published a checkout's change as one
commit and a second one after the checkout had moved onto the first. It refused a checkout
that had only fetched a newer commit and a checkout with a changed saved case. The requests
it sends, made by hand in its order, were refused once a pull had overtaken them between
the write and the publish. Saved cases do not travel in a draft yet, so a change to one
reaches the server only as a commit that a pull deploys.

## 10. Edit in the browser

The editor in the browser becomes the main way to change workflows. A model does most of
the authoring, and the editor manages manifest data.

- Add a file tree, a code editor that shows the server's types and diagnostics, and forms
  for manifest data.
- Add a test panel that shows each call's mode before a run and defaults every host and
  connection call to refused. Save a test as a case.
- Compare two runs. Show a diff before publish.

**Exit test** — In the browser alone, open a past run, start a draft from it, pin a read
and mock a write through nested calls, rerun with zero external effects, save the case
and publish. The publish adds exactly one commit.

## Migrate one workflow at a time

Inventory **published** workflows separately from drafts, including workflows outside
the automation API's visibility. Record each trigger, its settings, the model and
reasoning choice, the timeout and every caller. Port a workflow once the phase it
depends on has passed its exit test.

List the tools each agent actually calls. An agent harness can supply search or file
access that no node declares. An inference task starts with none, so each such tool
needs a connection or a decision to drop it. Review any prompt that names the old tool
bridge or asks for raw JSON. Preserve the business rules while aligning final-answer
instructions with `submit_response`.

Only one system owns a trigger source at a time.

| Stage  | What runs                                                                      | Evidence required to advance                                                                                                    |
| ------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Replay | Inputs recorded from n8n executions, run by hand with the write tools withheld | Decisions and intended actions match the recorded outcomes, including the cases that take no action                             |
| Canary | Unpublish the n8n workflow. Enable the Quasit workflow with a small batch size | No invalid success, lost item or duplicate action. Agree on acceptable decision quality, latency and token use before expanding |
| Retire | Raise the batch size. Port the remaining callers and manually invoked paths    | Rehearse the rollback. Confirm that nothing still calls the n8n workflow before removing its credentials                        |

For rollback, disable the Quasit workflow and republish the n8n workflow. Reconcile any
in-flight or uncertain writes against the destination before deciding whether an item
can be retried. Keep n8n installed through the observation period.

## Follow-ups

These wait until a workflow needs them or the migration is complete.

- **Retention** — Failed-run and all-run policies, configurable caps and automatic
  rotation ([#51](https://github.com/wyvernzora/quasit/issues/51),
  [#52](https://github.com/wyvernzora/quasit/issues/52),
  [#53](https://github.com/wyvernzora/quasit/issues/53)). Required before unbounded
  history becomes a problem in deployment.
- **OpenAPI connections** — Add the `openapi` connection through UTCP once a service
  publishes a specification. Delete that service's handwritten HTTP wrapper tasks.
- **Webhook source** — Add when a workflow needs to start from an inbound request.
- **Data tables** — Add typed tables if a workflow needs queries beyond a key prefix.
- **Evaluation** — Score live model decisions against reviewed cases, separately from
  deterministic tests and contract validation.
- **Mirror** — The commits the server publishes exist only in its own repository. Push them
  to a remote, from outside the server, before published work has to survive the loss of
  that repository.
- **External bundles** — Take tasks that another repository owns as published files, so
  that updating a bundle needs no pull.
- **API access** — Put the API behind something that authenticates, or authenticate it,
  before it leaves loopback.
- **Concurrent editing** — Work out, as one design, every way an edit and a publish, or two
  editors, can meet on the one draft: writes from two pages, text typed while a publish or a
  rebase is under way, and a deploy under an open page. Today each of these is settled on its
  own, by the draft's version, the server's lock and a second read in the console, and the
  console's README lists what that leaves open. An enhancement for after the console's first
  version.

### Monitor provider sign-in health

Tracked in [#16](https://github.com/wyvernzora/quasit/issues/16). Start with OpenAI
Codex OAuth. Pi stores an access token expiry and can refresh the token automatically.
That timestamp cannot predict when an operator will need to sign in again.

- Export `quasit_provider_access_token_expires_at_seconds{provider}` as a Unix
  timestamp when known. Omit it for API keys and unknown lifetimes. Only report
  a separate sign-in deadline if the provider supplies one explicitly.
- Track refresh failures, the last successful refresh and whether the provider
  requires a new login. Distinguish temporary outages from rejected credentials.
  Scraping metrics must never initiate a refresh or inference request.
- Document alert examples for repeated refresh failures near expiry and for
  required sign-in. A routine token rollover should produce no notification.
- Test with a fake clock and simulated refresh success, transient failure,
  revoked credentials and recovery. Expose no tokens, account IDs or raw errors.

### Sign in to providers from the web UI

Tracked in [#17](https://github.com/wyvernzora/quasit/issues/17). An operator should be
able to sign in for the first time or recover from an expired login using only a browser.

- Show configured providers, their sign-in status and a sign-in action. Reuse
  the health information above when available.
- Start with Pi's OpenAI Codex device flow. Show the verification link and
  short-lived user code, then report success, denial, cancellation or expiry.
  Allow a fresh attempt without restarting the server.
- Keep the page reachable when provider credentials are missing or
  expired. Enable affected models once sign-in succeeds. Preserve working
  credentials if a replacement attempt fails.
- Keep provider tokens on the server and codes out of logs.

**Exit test** — From a fresh installation with persistent credential storage,
sign in through the browser, run a job and restart the server. Verify the
next job succeeds and an expired login can be renewed without shell access.
