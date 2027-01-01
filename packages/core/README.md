# @quasit/core

Use `createEngine` with a catalog and one driver instance per registered kind.
The host chooses the root task and authorizes access to that entry point. Each run
pins a catalog snapshot before resolving nested tasks and host operations.

A catalog's `snapshot()` resolves to `{ tasks, commit? }`: the task revisions by name and, when
the catalog reads its tasks from a commit, the hexadecimal object name of that commit.
`inMemoryCatalog(tasks, commit?)` names the commit it is given in every snapshot, and none without
one.

## Values

Every input and output is JSON data, and a value may nest at most 256 objects and arrays deep,
counting the outermost as one: `{}` is 1 and `{ "a": [] }` is 2. Anything else, such as a cycle, a
`Date` or a deeper value, is refused with `invalid` and an error that holds nothing of the value.
That goes for a run's input, a call's arguments, a binding's pinned values, a tool's result, a
task's output and the answers of a test run. Only a call's arguments in a recorded message are
kept as [malformed](#run-history) instead. A driver, a tool, a journal or a run store can therefore
rely on no value being deeper. The limit is on each value: a record that holds one, such as a
journal's step or a run's event, adds a few levels of its own. The limit is fixed, and has nothing
to do with `maxDepth`, which bounds how deeply calls nest.

## Tool grants

A manifest requests a local alias and target for each tool. For example, a
classifier might request `{ alias: "lookup", target: "policy/read" }`. The host
can supply an implementation and limit access to that caller.

```ts
const engine = createEngine({
  tasks,
  drivers,
  tools: [policyReader],
  policy(caller, binding, target) {
    return (
      caller.manifest.name === 'classifier' &&
      binding.alias === 'lookup' &&
      target.kind === 'host' &&
      target.contract.name === 'policy/read'
    );
  },
});

try {
  const { output } = await engine.invoke('classifier', input);
  return output;
} finally {
  await engine.close();
}
```

The policy runs once per declared binding in the reachable graph before any
execution opens. It must synchronously return `true` to grant access. Omit it
to deny all tool requests. Each child receives its own grants. A driver sees
local contracts and calls `invocation.call(alias, input)`. The host operation
receives only validated arguments and a cancellation signal. Keep credentials
in the callback and enforce resource restrictions there.

A host tool, static or listed by a [source](#tool-sources), may set `driver`, the name a trace
shows for what runs it (`host` when absent), and `readOnly: true` to say that it only reads. That
mark is the tool's own claim, kept for display and warnings: the engine enforces nothing with it,
and any value but `true` counts as absent.

Each target name must identify exactly one host operation or catalog task.
The optional `revision` pins a task. The optional `expected` input and output
schemas must match the target structurally, including array order. Cycles,
missing targets and incompatible bindings fail before the root starts.

The optional `with` pins part of the target's input for every call through
that alias, such as `{ alias: "get_note", target: "storage/get", with: {
namespace: "notes" } }`. Two aliases can bind one target with different pins.
The caller sees the target's input schema without the pinned properties, in
`properties` and in `required`, and sends the rest. The engine merges the
pinned values into its arguments, so the target, the trace's input and the
`maxBytes` charge all see the merged input. A call whose arguments already
have a pinned key fails with `invalid` before the target runs, like arguments
the target's schema rejects, or with `tool` when a test run refuses the call, and the trace records it with the arguments as
sent. `expected` still compares the target's full schemas.

A pin may name only properties that the target's input schema declares under
its own `properties`, and the values must satisfy their schemas. The target's
schema must not have `$ref`, `const`, `enum`, `allOf`, `anyOf`, `oneOf`, `not`,
`if`, `then`, `else`, `dependencies`, `dependentRequired`, `dependentSchemas`,
`patternProperties`, `propertyNames`, `minProperties` or `maxProperties` at its
root, because removing a property could change what those mean. The schema
left to the caller must still compile. Otherwise the run fails with `invalid`
before the root starts. Like any failed run, `invoke` rejects with only that
code, as `Task invocation failed: invalid`. The alias, the schema and the
values never reach its caller. Values that are not [JSON data](#values) fail the same way, before
the policy is asked. `inMemoryCatalog` copies its tasks before that, so a pin it cannot copy, such
as a function, fails a run with the copy's own error.

Closing the engine stops admission and waits for outstanding work before closing
its owned drivers. Pass an abort signal to `invoke` to cancel a run. Drivers
and callbacks must honor cancellation or they can delay cleanup indefinitely.

## Tool errors

A host operation that answered, but with an error its caller can act on, throws
a `ToolError` with a short text, such as `throw new ToolError('Ticket 7 is
closed. Reopen it first.')`. The call still fails with `tool`, and the direct
caller reads the text with `reportedError(error)`. Core keeps at most the first
1,024 characters and charges their UTF-8 bytes against `maxBytes` like an
output. Anything else the operation throws, an `Error`, a string or an object
with a `text`, fails with `tool` and no text, so its message never leaves the
operation.

```ts
try {
  return await invocation.call('lookup', input);
} catch (error) {
  const text = reportedError(error); // undefined unless the tool threw a ToolError
}
```

Put in the text only what the operation would put in an output: never a
credential, a token or a private detail of the request. The text goes no
further than the direct caller. A task that fails because of it fails with its
code alone, so the task's own caller, the run's `RunError` and every API above
it see no text. The trace keeps it, as described under run history.

### A run's own host tools

Pass `tools` to `invoke` or `start` to give one run its own implementations of host tools the
engine has, for example over stores that only this run uses. Each replaces the engine's tool of its
name for that run and must have exactly that tool's contract and schema tier, so the policy and
every bind rule see what any other run sees, and a run cannot gain a tool this way. Any other tool,
or one that is not valid, fails the run with `invalid` before it is admitted. Other runs keep the
engine's tools.

### A run's own tasks

Pass `tasks`, a `TaskCatalog`, to `invoke` or `start` to have one run read its tasks from that
catalog in place of the engine's, for example a workspace with changes no other run should see.
The run takes one snapshot of it, and its whole call tree resolves against that snapshot. Drivers,
tools, sources, the policy and the limits are the engine's. Other runs read the engine's catalog.

### A run's own sources

Pass `sources` to `invoke` or `start` to have one run ask those [tool sources](#tool-sources) in
place of the engine's, for example the connections a host holds when the run starts, which the host
keeps open until the run's `settled` resolves and may then close. The option is read once, when the
run starts, and the run's whole call tree asks only those sources. They follow the rules of the
engine's own, and sources that break them fail the run with `invalid` before it is admitted. Other
runs ask the engine's sources.

## Tool sources

Pass `sources` to `createEngine` for tools that an external server publishes.
Each source has a name of one path segment and a `list(signal)` method. Its
tools must be named `<source name>/<tool>`, such as `tickets-api/search`.

```ts
const tickets: ToolSource = {
  name: 'tickets-api',
  list: (signal) => client.listTools(signal),
};
const engine = createEngine({ tasks, drivers, sources: [tickets], policy });
```

Each run asks a source once, after it opens the run record and before it
binds tools, so a server change applies to the next run. Only sources whose
namespace the reachable graph names are asked, including branches that may
never run. Sources are asked concurrently with a signal that aborts on
cancellation or the deadline. The listed tools exist for that run only and
bind like static `tools`, through the same policy and compatibility checks.
A listed tool can select the foreign schema tier.

A source that rejects, lists an invalid or duplicate tool, or lists a tool
outside its namespace fails the run with `unavailable`. So does a listed tool
that the run binds whose contract does not compile. Only bound tools are
compiled, and a static tool whose contract does not compile still fails the
run with `invalid`. A source that does
not answer before the deadline fails it with `timeout`. Neither the error nor
the history includes the source's own error. Asking a source does not
count as a tool call. An empty, multi-segment or duplicate source name, or a
static tool inside a source's namespace, fails `createEngine`. The host owns
each source and closes it after the engine.

A host that shows a source's tools outside a run, such as a listing of what a workspace can call,
applies the same checks through two exports. `sourceTools(name, tools)` returns what a source named
`name` listed, by tool name, as a run registers it, and throws a `QuasitError` with `invalid` for a
list a run would refuse as a whole: an invalid or repeated tool, or one outside the namespace.
`namespace(name)` is the part of a tool or task name before its first slash, the source that would
own it, or `undefined` when the name has no slash or nothing on either side of the first one.
`compileContract(tool)` compiles a tool's input and output schemas by its tier, as a run that binds
the tool does, and throws a `QuasitError` with `invalid` when either does not compile. The engine
calls both itself, so a host that uses them cannot disagree with a run. A thrown message can quote a
tool name or schema detail from the source, so do not show it to a caller.

`checkBindings({ tasks, drivers, tools?, listed?, policy? })` checks every binding of every task in
`tasks` without running anything, for a host that reports all of a workspace's problems at once
where a run stops at its first. `drivers`, `tools` and `policy` are what `createEngine` takes, and
`listed` maps each source's name to what it listed, as `sourceTools` returns it, or to `undefined`
for a source that could not be asked. It answers, by task name, one entry per binding in manifest
order. Each binding is checked on its own with the engine's own steps, in a run's order: the alias,
the target's existence and uniqueness, `revision` and `expected`, that the pins are
[JSON data](#values), the policy, the target itself (a
task's schemas and driver, a tool's contract, a listed tool's failing as its source), a cycle back
to the caller, then the pins. An entry is `{ status: "failed", code, message, pin }`, with the code a
run that binds it fails with and `pin` true when the pinned input is at fault; `{ status: "bound",
contract, schemaTier? }`, with the target's contract as the caller sees it, its input without the
pinned properties; or `{ status: "unverified" }` for a target in the namespace of a source that
could not be asked. Like `compileContract`'s, a message can quote a target's name, but a listed
tool's failure names only its source.

## Test runs

Pass `test` to `invoke` or `start` to make the run a test run, which tries a task with its effects
off unless the plan turns them on. The plan has two optional members, and `{}` is a valid plan:
nothing live and no answers.

```ts
const { output } = await engine.invoke('support/triage', input, {
  test: {
    live: ['tickets/get', 'kv/*'],
    answers: {
      'tickets/classify': [
        { input: { message: 'Where is my order?' }, output: { category: 'order' } },
      ],
      'tickets/route': [{ output: { applied: true } }],
    },
  },
});
```

`live` lists targets, each exact or `<prefix>/*`, which covers every name that starts with
`<prefix>/`. `answers` maps a target, a host tool, a source's tool or a task, to a list of entries.
An entry with `input` is a recorded call, and one without is the fixed answer for any input; a
target has at most one. The engine decides each call of the run's whole tree when it is made,
including the calls of nested tasks and those an inference task's model makes, on the input the
target would receive, after the binding's `with` properties are merged:

| Mode      | When                                                                    | The call            |
| --------- | ----------------------------------------------------------------------- | ------------------- |
| `pinned`  | A recorded entry of the target has an `input` equal to the call's input | Answers its output  |
| `mocked`  | Otherwise, the target has an entry without `input`                      | Answers its output  |
|           | Otherwise, the target is a task                                         | Runs, as in any run |
| `live`    | Otherwise, `live` names the host or source tool                         | Is made             |
| `refused` | Otherwise                                                               | Fails with `tool`   |

Inputs are equal as JSON values: the order of keys does not count, numbers compare by value, so
`0` equals `-0`, and arrays compare in order. When several recorded entries are equal, the first
is used every time. A recorded entry that does not match falls through, so it never makes a call
live. The root task always runs, and so do the model requests of an inference task that runs.

An answer is checked as a real call is: the call's input against the target's input schema, and
the answer against its output schema, with the same failure, `invalid`, and the call counts against
`maxToolCalls`, `maxBytes`, `maxDepth` and the concurrency of its caller. An answered task call is
also charged its input and its answer against the `maxBytes` of the task's own manifest `limits`,
and of every ancestor, as a run of it is, so a call over them fails with `limit` whether it runs or
is answered. The task's timeout counts too, from when the call has its slot until its answer is
accepted, so one of zero fails every answer with `timeout`. Its other limits, its calls, depth,
concurrency, model requests and tokens, bound only what a task does while it runs, so they mean
nothing for an answer. A refused call never reaches the tool. It fails as a host tool that
reported a [`ToolError`](#tool-errors) fails, so its direct caller can catch it and read
`Refused in a test run. Name it in live or give it an answer: <target>`, capped at 1,024
characters as any tool's error text. The text it reads costs bytes like an output. Binding is
unchanged: the policy, grants and every bind rule apply to the targets of `live` and of `answers`,
and an answer for a target the run never binds is no error. Only a
`test` that is absent or `undefined` makes a normal run. Any other value, `null` and `false`
included, that is not a plan of the shape above with no other member anywhere, that has two
entries without `input` for one target, or that has an input or an output that is not
[JSON data](#values), fails the run with `invalid` before it is admitted. Each
option is read once when the run starts, from the options object or its prototypes.

A test run records the conversation of every inference invocation that runs, as if
`history.captureConversation` were `true`. An answered call never runs and records none.

Each call's start in a test run's trace carries its `mode`. A task call that ran carries none, and
neither does any call of a run without `test`. An answered task call is recorded with the task's
name, driver and revision.

A test run asks its sources as any run does. When a source cannot list its tools, because it
rejects or lists what a run refuses as a whole, the run still binds every tool it binds from that
source, each marked `unlisted: true` in the trace, so a recorded run replays with every service
away. Nothing can make such a tool's call, so it is never live: a call of it is answered when the
plan has an answer for it and refused otherwise, and one that is never called costs nothing. A
tool that a binding gives `expected` schemas is bound with them, under the foreign schema tier, as
if the source had listed them: `with` is checked against and narrows its input, and answers are
checked against its output. Two bindings of one tool that expect different schemas fail with
`invalid`, as a mismatch with a listed tool does. A tool that no binding gives `expected` gets a
contract that accepts any object in and out, and its `with` properties are fixed without a schema
to check them against, so its caller sees the same open input. An inference task's model is shown
the tool's input schema only: the expected input with the pinned properties taken out, or
`{ "type": "object" }`. Either way, answers match on the input with `with` merged in. When `live` names one of the tools the run binds from such a source,
exactly or by `<prefix>/*`, or the run ran out of time asking, the run fails as it would without
`test`, and so does a run without `test`.

## Run budgets and cancellation

Set `limits` on `createEngine` to choose ceilings for each root invocation.
A function in their place is called once as each run starts, so a host can
change them while the engine runs, and a run keeps the ceilings it started
with.
A manifest can lower them for its entire subtree, except `maxConcurrency`,
which each invocation takes from its own manifest under the engine's ceiling.
Each read of `invocation.limits` returns a snapshot of remaining capacity
and the invocation's own `maxConcurrency`.

| Limit              |     Default | Accounting                                                       |
| ------------------ | ----------: | ---------------------------------------------------------------- |
| `timeoutMs`        |   1,800,000 | Time to open the task, then again to run it; see below           |
| `maxDepth`         |          16 | Tool edges from the root, including host operations              |
| `maxConcurrency`   |           8 | One invocation's task and host calls in flight, through cleanup  |
| `maxToolCalls`     |     100,000 | Task and host calls admitted for dispatch                        |
| `maxModelRequests` |      10,000 | Provider attempts, including retries and summaries               |
| `maxTokens`        | 100,000,000 | Reported usage per attempt                                       |
| `maxBytes`         |  67,108,864 | Compact UTF-8 JSON for each input and output, plus progress text |

All limits are nonnegative safe integers. Calls reserve capacity synchronously.
A call past `maxConcurrency` waits for a slot, first in, first out. It starts
no work while it waits, and its callee's own timeout starts when it leaves the
queue. A task's own timeout counts from when its scope is created, at admission
for the root task and when the call gets its slot for a callee, until its
driver has opened it, and then starts again from that moment. Opening, such as
waiting for an inference session, and running therefore each get at most the
timeout, and every caller's deadline still bounds both. A run can thus last up
to the time its root task took to open plus the timeout. A run that is
[evaluated by a clock](#evaluating-a-run-against-a-journal) gives a task one time for both. If the caller stops
first, the call never runs. It fails with `timeout`
or `limit` when the caller ran out of time or budget, and with `cancelled`
otherwise, even when the caller returns or throws a failure of its own. A limit
of zero fails every call with `limit`.
Adapters must reserve each provider attempt with `invocation.reserveModelRequest?.()`
and emit usage deltas as they arrive. Usage is retrospective. Concurrent attempts
can exceed a token allowance before the provider reports it. The engine charges
the larger of the reported total and the known category sum. Overlapping
breakdowns count once, even if the harness supplies zero for a missing total.

Pass `{ cancel: true }` to `engine.close` to cancel admitted runs, including
pending opens. Cancellation rejects the waiting caller promptly. The engine
still drains outstanding work and disposes late opens before closing drivers.
A validated result survives cancellation during cleanup. If cancellation races
a host operation, `invoke` calls `onUncertainEffect` with its alias and target.
Reconcile the operation with the host before retrying. The engine never
automatically repeats a write.

## Evaluating a run against a journal

`evaluateRun(host, run, journal)` evaluates a root task as a run that can be taken up again: when
the process dies, another evaluates the same run against what the first one saved. `createEngine`
does not use it, and its runs are recorded only as described under [run history](#run-history).
The host implements `Journal`, which stores what `record` is given and names each step.

```ts
const { response, result, settled } = evaluateRun(
  { tasks, drivers, tools, policy },
  { task: 'classifier', input },
  journal,
);
```

The host may also give `decorateEdge`, a function of the calling task, a binding and the host tool
that it leads to. The calls of that one binding then run the `execute` of the tool it returns. All else
of the returned tool is ignored, and other bindings of the same tool keep their own. It is not asked
for a task, nor for a tool that a test run bound without its source. A call that the journal or the
test plan answers executes nothing. A recorded entry of the plan answers only the very input that the
target would receive, so here the order of its keys and the sign of a zero count too. That `execute` gets a third argument, `refuseStopped`, which throws once
the task that made the call was stopped or its time is over, also when the process was too busy for the
signal to abort. It looks at that one task and at those above it, so another task of the run may still call.
A host that waits for anything before it sends a call asks it right before each time it sends. The fourth,
`issued`, is the call's path in the run and the recorded time of its open, both the same in every
evaluation. A call can be made long after it was issued.

Every call takes its positions in the journal when the task issues it, in that order: an open and a
result for a host tool, an open for a task, whose close takes its position when the task ends. The
root is opened first and closed last. The calls of a run have their turns one at a time, in that order, and
a task gets one answer at a time. A driver must therefore call `invocation.drained?.()` whenever it has
issued all it can until it gets a reply, and never while it is returning. A report while none of the
task's calls is unanswered changes nothing. A task whose driver does not report, or that waits for
something other than a call, is stopped by its deadline.

Calls of tools that a [source](#tool-sources) listed begin before their turns. Once the task has issued all
it can, those among its next `maxConcurrency` calls begin together, each as soon as its open is stored. None
begins before a call of a task, or of one of the host's own `tools`, that was issued earlier has ended. All
are charged, checked and stored in their turns, whichever ended first, so up to `maxConcurrency` answers wait
uncharged. A tool must return an answer of its own each time: of one object that two calls under way at once
return and change, both get what it held last. If the process dies, all calls that had begun and not had
their turns are left without a result.

A driver can ask for something itself with `invocation.ask?.({ target, input }, send)`, as the
[inference driver](../driver-inference/README.md#recorded-answers) asks a model. Such a request is numbered among the
task's calls and takes two positions when it is issued, an `ask` with the `input` and an `answer`. `send` runs when the
request has its turn, inside the write of the `answer`, with the request's path in the run and the recorded time of its
`ask`. It is not called if the answer is saved. What the request uses is told as in any other run, by
`invocation.reserveModelRequest?.()` and a `usage` event, before `send` settles. The `answer` says how the
request ended, as a call's result does, and has beside that `requests` and the `usage`. `requests` is 1 if the driver reserved the request, also where
none was left of `maxModelRequests` and that ended the task, and otherwise 0. It is charged to no `maxBytes`. The driver
issues nothing else until it has the answer, and need not report that it is drained.

A task takes one more position, an `enter`, when it has its turn, and its time begins then. That is
after its caller has issued all it could, so a child's `enter` can come long after its open. The driver
is opened once the `enter` is written, unless the task was stopped by then, by its own deadline too. A
task has no `enter` if it was refused, if its input breaks its contract, if a test run answered it, if
it was cancelled before its turn, or if it could not start, because its limit is zero or its caller had
stopped by then, at its time or at another limit. The root has none either if its run failed or ran out
of time before its tools were bound.

The journal stores each step with `at`, when the step took its position, in whole milliseconds since the
epoch by a clock of its own. `record` gives that time to what makes the step's body and resolves with
both. They time a task:

- A task's `Invocation.startedAt` is the `at` of its open, however late the task starts, and the same in
  every evaluation. A driver that fixes its task's clock there, as the
  [TypeScript driver](../driver-typescript/README.md#dates) does, lets the task read one time each time.
- An `enter` holds `deadlineAt`, until when the task may run: its `timeoutMs` from the `at` of the `enter`,
  but never past the `deadlineAt` of its caller, or past that of the run for the root, which the host gives
  with the run.

A host that also gives the run a `clock` has each task stopped at the end of one time, in which its `enter` is
stored, its driver is opened and it runs. `clock.now()` is the clock by which the journal gives each `at`, and
must not go back. The run's time is over at the earlier of `clock.endsAt` and its `deadlineAt`.

- A called task's time begins at the `at` of its `enter`. The wait for its turn and the check of its input cost
  it nothing, and only its caller can be stopped by them. One whose time is over once the `enter` is stored
  ends with `timeout` and its driver is not opened.
- The root's begins as soon as its open is stored, and is over no later than the run's. So its tools are bound
  within it.
- No task goes past the end of one above it.

A later evaluation with a `clock` goes on with the time of what is saved and renews none of it:

- Until every saved position was matched, the time of no task that has a saved `enter` or close counts, nor
  that of a task above it. Such a task is run again however long ago its end was, and what it does is compared
  with what is saved. Nothing new is made until then.
- From then on a task whose `enter` is saved is over at its recorded `deadlineAt`, or sooner if the run or a
  task above it is. It has no more left than its own limit, however far the clock was set back meanwhile. The
  saved `enter` stays as it is, and bounds what is recorded of the tasks that this one then calls.
- A task whose `enter` is the last that is saved of it has its driver opened only if any of that time is left.
  One whose `enter` says that it had no time then never has it opened again.
- A task that goes on over what is saved without another saved position being matched is stopped with
  `timeout`. Its own limit is counted for that from its `enter` and again once its driver is opened, and
  whether a position was matched is looked at once per limit.
  So the stop comes between one and two limits after the last match, or after the task was entered again or
  its driver was opened where that is later: with a limit of 100 ms, a match at 10 ms and nothing after it, at
  200 ms. A driver may allow less: the TypeScript driver gives a task's code its limit only once, so all that is
  saved of such a task has to be gone through within one limit.
- Until a task whose `enter` is saved is entered again, its time does not count at all, so a root whose tools
  are never listed is ended only by the run's `signal`.

Without a `clock`, a task's time is counted as the served engine does: from when its call goes on, and again
once its driver is opened. So is that of a task whose `enter` an earlier attempt saved.

A task gets an output as its JSON text would give it, so no two places in it are one object, but with
the sign of each zero. An output is copied and the code of an error is read as the engine gets them from a
driver, so a driver that changes either later changes nothing of how its task ended.

A repeated evaluation keeps these promises:

- A call whose result is saved is not made again. The task gets the saved result.
- A request of a driver whose answer is saved is not sent again. The driver gets the saved answer, and its `requests`
  and `usage` are spent again, so a limit that it passed stops the task again.
- Nothing new is made or written until every saved position was issued again under its saved name.
- A failed call is saved as its code, its message, cut to 1,024 characters, and the text the tool
  [reported](#tool-errors), if any. The task gets the failure from that, the first time too, so it
  takes the same branch when it is repeated.
- What the run spent is spent again. A saved result is charged its `chargedBytes` once, right before the
  task gets it, and all else is charged as it happens again. So every limit but `timeoutMs` refuses the
  same call or stops the same task, also one that ended exactly at its limit. One case is left open: a
  limit that stops a caller while the open of a call of its is being stored leaves that task without an
  `enter`, and a repeated evaluation can then differ from its journal.
- A saved result has `chargedBytes`, what its answer was charged: the bytes of the output, also of
  one that broke the tool's contract or was over a limit, or of the reported text. It is zero where
  nothing was charged, and the largest safe integer for an output that counts more bytes than that.
  The task gets none of this, and a task's close has no such member, since a repeated evaluation
  charges what the task does as it does it again.
- How a saved result ended is trusted. Only its charge is checked: against the output or the reported
  text that it holds, and, if it is not zero, by whether it finds room exactly where the call did not end
  with `limit`.
- An evaluation that is no longer the same one stops with a `ReplayError`, which no task can catch: when
  a name differs, when something is saved that the evaluation cannot reach, when a saved result cannot
  have cost what it says, when steps of a task are saved without its `enter`, or when a saved `enter` of
  a called task has another end than its own time and its caller give it. Such a task's driver is not
  opened. The root's `enter` is taken as it is saved: its end is the one that the attempt which recorded it had,
  though a host may give the run another since. A task whose open alone is saved starts as a new one does. When
  the journal itself fails, the evaluation stops with the journal's own error.

A step's name covers the version of this order (`journalProtocol`), the call's path, the kind of
step and its subject, whose members are:

- `alias`, the binding that the task called, since two can lead to one target. The root has none.
- `target`, and `revision` when the target is a task. That of a request is what its driver gave.
- `mode`, how a test run answers the call.
- `leaf`, `true` in the open and the result of a call that has both, which are then at adjacent positions, and in an
  `ask` and its `answer`. A call that has a close instead lacks it. It follows from which positions the call took, not from the name or
  the kind of its target: a task that a test run answers has a result, and a task's call that was refused has a
  close.
- `input`, the exact input after pins, as it was when the call was issued, any JSON value a task sends
  included. The root always has it.
- `pinConflict`, `true` when that input could not take the binding's [pins](#tool-grants), because it sends a
  pinned key or is no object. A call that the pins fit can have the same input.
- `refusal`, in place of `input` when a task issued the call and it was refused before it could run,
  as when it is over a limit: the code, the message, which says which limit, and `chargedBytes`, what
  the input was charged all the same. Two calls that one limit refuses can so have equal subjects, but
  only if they cost the same.
- `outcome`, in a close only, as it is saved, so a nested task that ends otherwise than it did is a
  difference.

`name` must tell apart every two subjects that differ, `0` and `-0` in an input included. If it
throws, the run ends as a journal failure. A close's subject holds the outcome as well, so any limit
that a journal puts on a subject must be above an input and an output together with the subject's
other members.

When the host aborts the run's `signal`, `result` rejects at once with an ordinary `cancelled`
error. That is no outcome of the run, and a host that lets a durable library store it as the run's
failure makes the run impossible to take up again. The evaluation gives no outcome to a call that a
stop cuts off, whether the signal, a difference or the journal stopped it. A write that still waits
for its turn may never settle, even if it has already run the tool of a source. What becomes of a
write that had begun is up to the journal.

A task's deadline aborts its signal, and so does going over its `maxBytes`, `maxTokens` or
`maxModelRequests`. The other limits stop nothing. A call beyond `maxToolCalls` or `maxDepth`, any call
where `maxConcurrency` is 0, and a call whose input is over its target's own `maxBytes` are refused,
and the task goes on.

An evaluation tells three things apart:

- `response` is what whoever waits for the run may hear first. It ends as `result` does, or before that
  with `timeout` as soon as the root's time is over while the root still goes on, whatever holds its driver or
  its calls. That is not the run's outcome, since the journal can still fail or differ. Nothing may be
  stored, released or taken up on it.
- `result` is the run's outcome. It settles once the root's close is recorded and all that is saved was
  matched. A difference from the journal or a failure of it is that outcome also after a notice of the end of
  the time, and the first of them is kept whatever comes after it.
- `settled` resolves once every driver has ended and was disposed and no tool runs any more.

The root is closed once it has returned, failed or been stopped and all its calls have ended. Those that
had no turn end in the order they were issued: one that had begun once its tool has ended, the others without
an effect, and one that was refused keeps its refusal.
An output or a failure that came in time stays the outcome, also when the calls, the close or the driver's
disposal end after the root's time. The close does not wait for the root's driver, so one that ignores its
signal holds `settled` and not `result`. A tool that ignores its own holds both. The host's own limit on a run
is what ends such a run.

A caller hears the `timeout` of a task it called as soon as that task's time is over, while the caller itself
goes on. It does not wait for the task's driver, its disposal or its calls:

- The task issues nothing more. The closes of all that it had called and then its own take their positions
  before the caller hears of it, so whatever the caller issues comes after them.
- What the caller then does can depend on nothing that is not stored. Its next steps, its own close
  included, and the results of calls that it had made before and that then end are written only once the
  task's close is, and that once all below the task is. A tool of the
  task that ignores its signal therefore holds the outcome of the run. A close that the journal refuses
  ends the run, whatever the caller made of the timeout.
- No other call begins until the task is closed, its driver has ended and was disposed and its tools have
  stopped. A usage that it reports by then is still charged, to the nearest task above that goes on.
- A caller that returns meanwhile does not wait for the task's driver, and nor does `result`. `settled` does.

A task that ends in another way holds its caller until its driver has ended and was disposed: when it returns or
fails, goes over another limit, or is stopped with its caller. So does one whose `enter` an earlier attempt saved.

A host keeps what its tools and its journal use open until `settled` resolves, and what its journal
uses also until the journal's own writes have ended. When the signal, a difference or the journal
stopped the evaluation, calls may still be ending after `result` has rejected, and a write that had
begun may still be going on after `settled`, which does not wait for it.

It does not promise more than that:

- A tool that did its work without its result being saved is called again, and so is a driver's `send`. A
  host that must not repeat a call has to look for one without a result before it evaluates the run, as the server's
  [durable runs](../server/README.md#evaluated-runs) do.
- A call that was issued and whose open was not saved left no trace. The repeated evaluation makes
  whatever is issued in its place, and nothing notices if that is another call.
- Of a deadline only the close of the task that it ended is recorded, not when that was. A repeated evaluation
  has no clock for what is saved and compares it step by step. One that meets a saved end by time, a call that
  was cancelled before its turn or a call that was refused for time is not sure to take the same way. If it
  takes another, it stops with a `ReplayError` and makes nothing new.
- Once a limit or its deadline has stopped a task, every call of the task that has no answer yet
  rejects with that stop, in the order the calls were issued and one that had already been refused
  included, where the served engine answers some of them otherwise, though the run ends the same.
- The record does not tell a write that may have happened from one that never left. Of a tool that was called
  and whose task ends before the call has its turn or during that, `timeout` is recorded if the time ran out,
  `limit` if a limit was passed and `cancelled` if the task simply returned. Each is also recorded of calls
  whose tool was never called, `timeout` if the time ends while the call's record is being stored or if a run
  is taken up after its time. So no code tells whether the tool was called. If the task simply returned, the
  run itself can be `succeeded`.
- A tool that changes the run's own database inside a transaction is not supported. A result takes
  its position when the call is issued, so a writer that owns a session from then on would hold it
  while the call waits for its turn.

## Run history

Every invocation returns `{ runId, output }` or throws a `RunError` with `runId`
and a stable `code`. The error is a fresh `QuasitError` without the original
message or cause. Recording is optional. Pass a host-owned store to enable it.

A run's header, and so its summary and trace, records `commit` when the catalog snapshot the run
took names one, and has no `commit` key otherwise. A run that fails before its snapshot resolves
has none. A run whose task is missing from the snapshot keeps the snapshot's commit. A run store
accepts only a commit of 40 or 64 lowercase hexadecimal characters and rejects any other value
with `codes.invalid` before it writes anything, which fails the run as any failed header write
does.

The header of a [test run](#test-runs), and so its summary and trace, records `test: true`, also
when the run fails before its task resolves. Any other run's header has no `test` key, and a store
keeps the key only with the value `true`.

A snapshot can also name `overlayDigest`, the SHA-256 digest of changes its tasks were read under,
as a host's catalog for [a run's own tasks](#a-runs-own-tasks) may. The run's header, summary and
trace then record it, the same way as `commit`, and any other run has no `overlayDigest` key. A
store accepts only 64 lowercase hexadecimal characters and rejects any other value with
`codes.invalid`.

A host that starts a run for one of its workflows passes `workflow: { id, name }` to `start` or
`invoke`. The run's header, summary and trace record it, and any other run has no `workflow` key.

A host can say what started a run by passing `origin` to `start` or `invoke`, one of `runOrigins`:
`request`, a request the host received, `trigger`, one of its workflows' triggers, or `failure`, the
host reporting a failure. A run that reports the failure of another run can also be given
`failedRun`, that run's ID. The run's header, summary and trace record each one passed, and a run
started without one has no such key. The engine records exactly what it is given and derives neither
from anything else, nor from `workflow` or `test`, so a host can start a workflow's task on request.

A run's summary, and so its trace, records `endedAt`, the `at` of its `ended` event, once the run has
an outcome. A running run has no `endedAt` key, and neither has one marked `interrupted`, because no
store sees when a crashed run stopped.

```ts
const store = inMemoryRunStore();
const visible = new Set<string>();
const engine = createEngine({
  tasks,
  drivers,
  history: {
    store,
    canRead: (id) => visible.has(id),
    capture: ({ name, direction, path }) =>
      name === 'classifier' &&
      direction === 'output' &&
      path.length === 1 &&
      path[0] === 'category',
  },
});

try {
  const { runId } = await engine.invoke('classifier', input);
  visible.add(runId);
  return await engine.runs.read(runId);
} finally {
  await engine.close();
}
```

Keep the store private. Give inspectors `engine.runs` or a separate
`runReader(store, canRead)` for their principal. Listing and lookup require
explicit permission and work after engine shutdown. Lookup checks permission
again after the load. Denied runs look absent.

A long-lived host can learn the run ID before the run finishes. `start`
resolves once the task is resolved and, with history, the run's header is
stored, so a permitted reader already sees the run as `running`. A run that
ends before that point, for example an unknown task, a closed engine or a
failed header write, rejects `start` with the `RunError` that `invoke` would
throw. `result` then settles exactly like `invoke`. The engine observes its
rejection, so a host may drop it. `close` drains and cancels started runs
like invoked ones.

After a timeout or cancellation, `result` rejects at once while a driver that
ignores the abort may still be running. `settled` resolves once the run's work,
disposal and history writes have finished, and never before `result` settles.
It never rejects, so a host that must not start the next piece of work early
can wait on it.

```ts
const { runId, result } = await engine.start('classifier', input);
visible.add(runId);
respond({ runId }); // A client can read the running run now.
void result.then(record, record);
```

Pass `record: false` to `invoke` or `start` to run one call without a run
record, for example a frequent poll that usually finds nothing. Nothing
reaches the store for that run or its nested calls, and `historyIncomplete`
is never set. The returned run ID then names no stored run. Limits, the tool
policy and cancellation apply as usual.

By default, inputs and outputs are recorded as `{ redacted: true }`. A capture
policy approves field values before persistence, including each enclosing
object and array. Paths are arrays of keys with decimal strings for indices.
A denied value becomes `null` with its path in `redactedPaths`. Ordinary nulls
have no such entry. Missing fields stay absent. Field names remain visible
when using a policy, so keep sensitive keys and credentials out of captured
objects. Policy exceptions hide the whole payload. The failed finish of a host
operation that threw a `ToolError` carries its text as `errorText` only when the
policy approves that operation's whole output, which it is asked as
`{ name, direction: 'output', path: [] }`. Without a policy, or when the policy
denies or throws, the field is absent. By default, narration and rejected
submissions stay out of history. A recorded message's call whose arguments are not
[JSON data](#values) has empty `arguments` and `malformed: true`. Live event and
cleanup observers are trusted host callbacks and may receive private data.

Match starts, retries and finishes by invocation ID. Position is zero-based
within the parent. A call that waited for a concurrency slot is recorded when it
leaves the queue, and its start carries `queuedAt`, the time the call was made.
A call that never runs, because it fails in the queue or just as it leaves it,
still records one start with `queuedAt` and a failed or cancelled finish. That
start carries the call's input, which is charged against `maxBytes` when the call
is made, before it waits, because a waiting call holds its input. An input its
callee's own `maxBytes` cannot hold is never recorded as that call's input (what
the caller records of itself, such as a model's message that holds the
arguments, is not the call's record): every child task call,
whether it runs or a test run answers it, `pinned` or `mocked`, is checked for
that once, when it is made and before it can wait. One that fails the check
takes no slot and records a start without input or `queuedAt` and a finish
failed with `limit`. A refusal when the callee's budget is made, such as a
deadline already past, keeps its input. Each finish includes only that invocation's reported usage,
summed across local attempts, including the report that exceeded a quota and
any final reports during disposal. Sum finishes once to obtain the run total.
A start names its target and `driver`, a task's or a tool's. The start of a call to a tool that
declared `readOnly: true` as the run registered it carries `readOnly: true`, also when a test run
answers the call without calling the tool. A call to a task, an answered task call included, and a
call to a tool bound `unlisted` never carry it.
Inputs must fit the remaining byte budget before the field policy runs. A
rejected input never expands a shared subtree to capture its individual paths.
An unresolved request records only a failure under `<unresolved>`. A closed
engine rejects admission without creating a history entry.

The engine writes in order per run and awaits the start before dispatch.
A failed write stops recording and blocks further dispatch for that run.
Already completed operations keep their outcomes. Check `historyIncomplete`
on results and errors before relying on history. A store may contain only a
prefix of the run. Reconcile external effects before retrying.

Cancellation or timeout can release the caller before history is complete.
In this case `historyIncomplete` is true even if the engine already has a
validated output. The recorded child outcome survives cancellation during
disposal, though a cancelled parent cannot receive it. History finishes after
actual child work and disposal settle. Shutdown waits for that work and all
pending store writes. Configure timeouts in the store adapter. An unresponsive
store can delay shutdown indefinitely even after the caller has returned.

A run cut off by a host crash never records an outcome. At start-up, before
admitting work, the host calls `store.interruptUnfinished()`. It marks every
such run `interrupted`, seals it and returns its summary at most once, so the
host can notify about each one. A summary's `status` is one of `runStatuses`:
an outcome, `running` or `interrupted`. A crash or error after a run is marked but
before the host acts on the result loses that run's report. If a run cannot be
loaded, the call rejects and marks nothing. Call it only while no other process
or store instance holds a writer for an unfinished run. The engine never calls
it, and readers cannot reach it.

## Trigger state

A host that polls trigger sources keeps each trigger's cursor, the time of
its last poll and the error code of a failed poll in a `TriggerStore`, keyed
by a string the host chooses; the server uses a workflow's ID and source. `set` replaces the whole state, and values are copied on write
and on read. `inMemoryTriggerStore()` keeps the state for the life of the
process, and the engine never touches it.

## Leases

A `LeaseStore` holds named claims that expire by themselves, so that a host can
skip work another run already has. Keys are opaque strings that the caller
builds, for example one per item or one per group of items.

```ts
const store = inMemoryLeaseStore();
await store.claim(['item-1', 'item-2', 'item-3'], 600, 2); // [true, true, false]
await store.claim(['item-1', 'item-3'], 600, 2); // [false, true]
await store.release(['item-1']);
```

`claim(keys, ttlSeconds, limit)` walks `keys` in order and returns one boolean
per key. A key is won when no unexpired lease holds it, it was not won earlier
in the same call, and fewer than `limit` keys have been won so far, so of two
equal keys only the first can win. A won key is held for `ttlSeconds` from now.
A lost key's lease is untouched: a claim never extends a lease. The claim is
atomic: either every key it won is recorded or none is, and two claims never
both win the same key. `release(keys)` removes the leases of the keys given;
releasing a key nobody holds is not an error.

A lease has no owner. Nothing but `release` and its expiry ends it: a run that
ends, fails or is interrupted keeps it. A key that is not well-formed Unicode
or contains a NUL is refused with `invalid` before anything is written.

`inMemoryLeaseStore(now?)` keeps leases for the life of the process. Every
adapter reads time only from its `now`, milliseconds since the Unix epoch,
which defaults to `Date.now()`, so a test can move the clock without waiting.
The clock is assumed not to go backwards; if it does, a lease may be held a
little longer than its time-to-live, and adapters may differ.
The engine never touches the store.

## Key-value entries

A `KeyValueStore` keeps small pieces of runtime metadata between runs, such as
when an item was last looked at or a marker that it was already handled. Each
entry has a namespace, a key and a JSON value, and may expire.

```ts
const store = inMemoryKeyValueStore();
await store.set('inbox', 'seen/item-1', { at: 1700000000 }, 86400);
await store.get('inbox', 'seen/item-1'); // { value: { at: 1700000000 } }
await store.list('inbox', { prefix: 'seen/', limit: 100 }); // [{ key: 'seen/item-1', value: { at: 1700000000 } }]
await store.delete('inbox', 'seen/item-1');
```

Namespaces are disjoint: the same key in two namespaces is two entries, and
`list` never crosses a namespace. A value is any JSON value, kept as JSON text,
so what `get` and `list` return is a fresh copy equal to a JSON round trip of
what was stored; `-0` reads back as `0`. `get` answers `undefined` for a key
that holds nothing. `set` replaces both the value and the expiry: with
`ttlSeconds` the entry expires that long after the call, and without it never
expires, even if it did before. An entry is gone from the instant its expiry is
reached, the same instant a lease becomes free. Each `set` also removes every
expired entry, so they do not accumulate. Deleting a key that holds nothing is
not an error.

`list(namespace, { prefix, after, limit })` returns up to `limit` unexpired
entries whose key starts with `prefix` and sorts after `after`, in Unicode code
point order. That is the order of UTF-8 bytes, and differs from JavaScript's
default string order once a character outside the Basic Multilingual Plane
meets one from U+E000 to U+FFFF. `prefix` defaults to the empty string and is matched
literally. To page, pass the last key of one page as `after` of the next.

The store has no set-if-absent, compare-and-set or counter, so nothing in it can
serve as a lock: exclusion is what leases are for. Each operation is atomic and
the last `set` wins. A namespace, key, `prefix` or `after` that is not a
string, is not well-formed Unicode or contains a NUL is refused with `invalid`
before anything is read, swept or written, and so are a value that
`JSON.stringify` gives no text for, such as `undefined` or a function, a
`ttlSeconds` that is not a finite number and a `limit` that is not a
non-negative safe integer. Length and count bounds are left to the caller.

`inMemoryKeyValueStore(now?)` keeps entries for the life of the process and
reads time only from its `now`, as the lease store does. The engine never
touches the store.

## Secrets

A `SecretStore` keeps secret values by name for a host that sends them on its
connections' behalf, such as the token a connection puts in a header.

```ts
const store = inMemorySecretStore();
await store.set('tickets-token', 'Bearer made-up');
await store.list(); // [{ name: 'tickets-token', updatedAt: 1700000000000 }]
await store.values(); // Map { 'tickets-token' => 'Bearer made-up' }
await store.delete('tickets-token');
```

`list()` returns every secret in code point order of its name, each with only
its `name` and `updatedAt`, the time of its last `set` in milliseconds since the
Unix epoch: a listing never carries a value. A store that cannot recover a
stored value, such as one that encrypts and holds a value sealed with another
key, lists it with `unreadable: true` instead of failing. `values()` returns
every value by name, undefined for one that cannot be recovered, for the host
to read once when it starts and then keep current itself. `set` replaces the value
and its time, and deleting a name that holds nothing is not an error. The store
checks neither names nor values: the host does.

`inMemorySecretStore(now?)` keeps the values in the clear for the life of the
process and reads time only from its `now`, as the lease store does. The
engine never touches the store.

## Inspect a run

Pass a permission-scoped `RunReader` to `createRunInspector`. Each lookup
reads a fresh trace. A missing run, denied run or unknown invocation returns
`undefined`. Reader failures propagate to the caller.

```ts
import { createRunInspector, type RunReader } from '@quasit/core';

async function inspect(reader: RunReader, runId: string) {
  const runs = createRunInspector(reader);
  for await (const summary of runs.list()) console.log(summary);
  const tree = await runs.tree(runId);
  const root = tree?.calls[0];
  if (root) return runs.invocation(runId, root.invocationId);
}
```

`tree.calls` contains root invocations. Each invocation's `children` is a
list of `RunNode` values in trace order. Check `kind` before traversing a
child. An `invocation` has its own children and a zero-based dispatch
`position` among calls. A `turn` contains captured messages and a zero-based
`index` among that invocation's turns. The array order interleaves both.
Runs without conversation capture contain only invocations.

A run that failed before dispatch can have an empty `calls` array and a
run-level error. Select by `invocationId` to see a call's input and output
with redaction metadata, and the `errorText` its tool reported, if recorded.
Timestamps are Unix milliseconds. Unfinished calls omit the finish time and
duration. `incompleteTail` preserves the reader's warning about a partial write.

`retries` contains recorded timestamps and reasons. These notices alone
do not establish how many requests reached the provider. Node usage covers
that call alone. Tree usage adds each reported finish once, keeping overlapping
breakdowns separate. The total is marked incomplete for an unfinished trace,
a partial tail or a partial usage report. With no reports, usage stays absent.

### Capture an inference conversation

Enable `history.captureConversation: true` on the engine to record the
conversation for each inference invocation. A function in its place is
called once as each run starts, and the run keeps its answer. A test run
records it whatever the setting says. Read it after the run
using the classifier's invocation ID from the tree.

```ts
const chat = await createRunInspector(engine.runs).conversation(runId, invocationId);
for (const message of chat?.messages ?? []) console.log(message);
```

If you already have the classifier's tree node, its direct children contain
the same thread. Each turn groups the prompts leading up to one assistant
response with that response and any tool replies. An interrupted run can end
with just a prompt. Dispatched calls are separate invocation siblings.
Nested inference tasks have their own threads.

```ts
const messages = classifier.children.flatMap((child) =>
  child.kind === 'turn' ? child.messages : [],
);
```

Messages follow trace order. The system instructions and user input are
followed by assistant turns with ordered text and tool calls. Match each
tool reply's `callId` to the request's `id` in the corresponding turn.
A rejected submission, validation feedback and a later correction are
separate messages. Only the validated invocation output is authoritative.
A request can lack a reply if execution stops. Check the invocation status
and `incompleteTail`. Missing conversations return `undefined`.

This option records full prompts, narration, tool arguments and replies,
independently of `history.capture`. Keep credentials in host operations and
out of their replies. All readers authorized for a run can read its messages.
The thread preserves original turns across context compaction. See the
invocation's retries for compaction notices. Pi's synthetic summaries,
thinking blocks, signatures and transport diagnostics are excluded.
Malformed tool arguments appear as `{}` with `malformed: true`. Responses
that exceed the output byte limit are omitted.
Message usage describes that response. Use the run totals for accounting,
including retries and compaction, without adding message usage again.
