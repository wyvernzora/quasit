# Known issues left open

Defects and gaps we know about and have decided not to deal with yet. An entry says what happens,
when it bites and what a fix would be. Remove the entry in the commit that fixes it.

A finding goes here rather than into the change that found it, common or not, unless it is critical.
A critical one loses or corrupts a file, the draft or a run, runs something for real that was not
marked live, exposes a secret, records a wrong result, crashes the server or blocks a journey; so is
any fault in how the engine stores a run, runs several at once or recovers one. What is parked here is
fixed in batches, an area at a time. Planned features belong in [ROADMAP.md](ROADMAP.md), not here.

## Core

- **A run whose deadline passed while the process was busy can end with another code than
  `timeout`.** The deadline is noticed by a timer or by the next check, and two places take a failure
  before either: a run's preparation, whose failure keeps its own code
  (`packages/core/src/engine/create.ts`, such as `tool` from a policy that refuses), and a report of
  token usage over `maxTokens`, which is debited before the deadline is looked at and ends the run as
  `limit` (`packages/core/src/budget/run.ts`). It takes code on the host that blocks the event loop
  past the deadline and then fails or reports. A fix would check the deadline first in both places.
- **A child task's schema that nests too deeply ends a run as `internal`.** The descriptor of a task
  another task may call is copied for the policy before the child's `input` and `output` schemas are
  compiled (`packages/core/src/bind/edge.ts`), and a schema thousands of levels deep cannot be
  copied. The same schema on the run's own task is `invalid`. It bites only a catalog that hands out
  manifests nobody has parsed; the catalog over files compiles both schemas first. A fix would
  resolve the child before its descriptor is copied.
- **Counting a long array costs more than it did.** The walk that counts a value's bytes and its
  nesting takes an array's members as pairs (`packages/core/src/snapshot-json.ts`): an array of a
  million numbers takes about 180 ms where it took 120, and about twice the memory while it is
  counted. A value that large is over most limits anyway, but it is counted before it is refused.
  A fix would walk the members without collecting them.
- **An in-memory catalog can name a task's fault by another error.** `inMemoryCatalog` copies and
  freezes its tasks before it compares their names (`packages/core/src/store/in-memory/catalog.ts`),
  and takes any `RangeError` of the copy for one of nesting. Two tasks of one name beside a task
  whose artifact holds a typed array reject with the freeze's `TypeError`, not `Duplicate task`, and
  a getter that throws a `RangeError` of its own is refused as `Invalid tasks`. A getter in a pinned
  value that throws is likewise reported as `invalid`, whatever it threw
  (`packages/core/src/bind/pin.ts`). It bites only tasks built in code that hold getters or typed
  arrays; a manifest parsed from a file holds neither. A fix would compare the names first and tell
  a stack overflow from another range error.
- **A value too large to count ends a journalled run where the served engine stops one task.** A
  payload that repeats an object can count more bytes than a safe integer holds. An evaluation
  against a journal charges such an input or output of a call as the largest safe integer
  (`packages/core/src/journal/byte-charge.ts`), which every account above the call lacks, so the
  root ends too. The served engine refuses the count itself (`packages/core/src/budget/run.ts`),
  which stops only the task that made the call, and a caller that catches that failure goes on. A
  task's own output is charged the served engine's way in both. The first and a repeated evaluation
  agree with each other. A fix would stop the calling task alone and record that in the result.
- **How a saved result ended is trusted as it was sealed.** A repeated evaluation checks a result's
  charge against the answer it holds and against the room there is, and nothing else
  (`packages/core/src/journal/saved-charge.ts`). A `limit` with a charge of zero is delivered though
  the run had room, and the charge of a call that was refused before it could run is not compared
  with the room there is, since no account takes it. It bites only a journal that holds what no
  evaluation wrote, which takes the server's key. A fix would record in the result what ended the
  call.
- **The times of a saved entry are trusted beyond what bounds them.** A repeated evaluation checks only
  that a called task's end follows from the time of its entry, its limit and its caller's end
  (`packages/core/src/journal/open-call.ts`). A root's end of `-1` or of a fraction passes, and so does a
  called task's time that is a fraction or beyond the safe integers when its caller's end is the tighter
  bound. The server's frames refuse all of these, so only a journal of another kind can hold them. A fix
  would refuse a time that is not in whole milliseconds as the entry is read.
- **A task that is stopped before its entry can be refused when its run is evaluated again.** A task
  of a journalled run that is stopped between its open and its entry saves an open and a close. If the
  run is evaluated again and the task gets further before the stop, it reaches its entry, finds its
  close saved without one and stops with a `ReplayError`, also when it would have been stopped again.
  The other order is refused as well: a task of which an entry was saved and that is stopped before it
  the next time. Two places stop a task there. A called task is given its account once its open is
  stored (`runCall` in `packages/core/src/journal/task-calls.ts`), so a caller that runs out of time,
  or over another limit such as `maxBytes`, while that open is being stored leaves it without an
  entry; a repeated evaluation does not wait for the open and gets to the entry. A caller with 80 ms
  whose child's open took 160 ms to store showed it. The root records its entry only once its input is
  charged and its tools are bound, and both look at its deadline
  (`packages/core/src/engine/evaluate.ts`); a source that took 150 ms against a root limit of 100 ms
  showed it. Where the host gives no clock there is a third: a called task's time then still starts
  when its account is made and is looked at right after, so its own limit can stop it there too. A fix
  would record what stopped the task and where, so that a repeated evaluation can take the stop from
  its journal instead of timing it again. The server no longer evaluates a durable run again that has
  a saved step, so only another host of core meets this.
- **A deadline keeps the end that the one above it had when it was made.** It takes that end once
  (`#inherited` in `packages/core/src/budget/deadline.ts`), so a parent that is tightened, begun or
  restarted after a child was made leaves that child with the older end. A parent of 1,000 ms that was
  tightened to 50 ms after a child of 500 ms was made left the child with 440 ms after 60 ms. No
  driver of this repository does that today. One that makes a call while it is opened would, where a
  task's time is counted again after the open (`executeTask` in
  `packages/core/src/invocation/execute.ts`). A fix would have a deadline ask the one above for its
  end each time.
- **In a run evaluated against a journal, a slow first call holds the places of calls that have ended.**
  A call keeps its place among `maxConcurrency` until its turn (`packages/core/src/journal/turns.ts`),
  since its result is only then charged and stored. With one slow call that many quick ones follow, no
  more than `maxConcurrency` of them start until the slow one has ended. A fix would free the place as
  the tool ends, and bound in another way how many answers wait.
- **An answer that came before its call's turn is lost if the task stops or the process dies.** The call
  is then recorded as stopped, or has no result, as if its tool had not answered
  (`packages/core/src/journal/host-call.ts`). The outcome of the run is not wrong. Keeping the answer
  would need another version of the stored form of a result, and a reader for both.

## Drivers

- **A `drained` callback that throws ends the host's process.** The TypeScript driver's sandbox
  calls the callback it is given from the worker's message handler
  (`packages/driver-typescript/src/sandbox/reports.ts`), outside the promise that `runSandbox`
  returns, so a throw there is caught by nothing. Core's own callback does not throw. A fix would
  fail the run instead.
- **A tool call that the token limit cut off is replayed as a finished one.** Pi's OpenAI Responses
  adapter refuses a call that never got its end only when the response ended as `toolUse`, so one that
  ended as `length` can hold such a call. The record cannot tell which call it is, and `replayResponse`
  (`packages/driver-inference/src/provider/replay.ts`) gives it an arguments delta and an end. Nothing
  acts on that end: Pi's agent loop fails every call of such a message, and the driver refuses such a
  submission. A fix would give the calls of a response that ended as `length` no delta and no end.
- **`projectResponse` called directly can throw an error with text of the provider.** A message whose
  getter throws, or that lacks its usage, makes it throw what it met, such as a `TypeError`, and not a
  `ResponseError` (`packages/driver-inference/src/provider/response.ts`). `collectResponse` replaces
  every such error. `modelRequest` beside it does not, so under a recorder a request with such an answer
  in its messages ends the task with that error. No answer of Pi is known to do so. A fix would catch it
  in `projectResponse`.
- **What a recorder answers is given to the model's session as it is.** `acceptedAnswer` in
  `packages/driver-inference/src/provider/recording.ts` does not check that an answer has the shape of a
  response, is of the model that was asked, or is within the recorder's bounds. Only a recorder that
  answers something else than it was given for that request meets it: a wrong tool call is then executed
  before the next request shows the difference. The answer to a request that the provider refused also
  has the kind of its failure added after its size was held to the bound, which is some 30 bytes. The
  recorder of durable runs answers with what it was given. A fix would check a saved answer as a new one
  is, and the recorder has to leave room for the kind.
- **A model stream that breaks Pi's event shapes is read loosely in places.** In
  `packages/driver-inference/src/provider/`: a message whose getter throws a `ResponseError` picks the
  reason `collectResponse` rejects with, though its object does not come out; an event's `type` that is
  no string is matched as text, so an array rejects as `source` and a `String` object is accepted; a
  `delta` on a start or an end event is neither checked nor counted in the bound; and a `role` that
  answers differently when read again is recorded as the second answer. No provider of pi-ai 1.10.0
  sends any of these. A fix would read each member once and refuse a `type` that is no string.
- **A recorder that answers without waiting for its own request still pays for it.** The function that
  sends refuses a call once the driver has seen `record` settle
  (`packages/driver-inference/src/provider/recording.ts`). A request that began before that goes on, can
  still go out if its credentials were being read, and ends the task if it fails, although the turn has
  its answer. What runs as `record` settles, such as a `then` on its own promise, can also still send or
  change the answer. Only a recorder that breaks its contract does any of this, and the one of durable
  runs does not. A fix would end an unfinished request when `record` settles.
- **An answer and a compaction are still ordered by the clock.** Pi compares an answer's time with the
  time of the latest compaction in two places. Under a recorder the driver waits for the next
  millisecond before it gives Pi an answer (`nextMillisecond` in
  `packages/driver-inference/src/provider/recording.ts`), so each answer is later than all that was
  stamped before it, also when saved answers follow each other at once. A clock that steps backwards can
  still make a stale answer look fresh or a fresh one stale, as it can without a recorder, and a later
  evaluation then asks another request than the first and fails. A fix would be an order of answers and
  compactions in Pi that does not go by the clock.
- **A source that was left after its second of grace can still report a failed credential.** A
  provider's stream that ignores its abort is left after a second (`untilAbandoned` in
  `packages/driver-inference/src/provider/receive.ts`), and Pi gets the fixed error. The stream is still
  read, so when it later ends with a 401 that is reported as a failure of the credential. The turn's
  error and the usage stay as they were. A fix would stop reading a stream once it is left.
- **A plain error from a reservation of a model request is replaced.** When `reserveModelRequest`
  throws something that is not a `QuasitError`, the turn fails with a new "Model request denied" and
  not with what was thrown (`packages/driver-inference/src/provider/attempt.ts`). Core's own
  reservation refuses only through its budget, so nothing reaches this yet. A host that reserves
  through a store that can fail will. A fix would keep the error that was thrown.
- **A durable run cannot ask a model of Amazon Bedrock.** Its client in Pi opens connections of its own,
  so no request could be checked or charged. Admission refuses such a task
  (`packages/server/src/durable/admission/graph.ts`), and a saved one is refused as it is prepared. A
  fix would need Pi to take a transport for that client.
- **Anthropic's workload identity does not work in a durable run.** Its library exchanges a token
  through the same `fetch` as the request. The exchange counts as the one send, and the request after it
  is refused (`packages/server/src/durable/models/transport.ts`). A fix would tell the exchange from the
  request and send it unrecorded.
- **Durable runs ask models over HTTP/1.1 and without a proxy.** The sender in
  `packages/connections/src/send/` has neither HTTP/2 nor proxy settings, so for a host that reaches its
  provider only through a proxy each request ends as `unsent`. A fix would give that sender a proxy.
- **A broken answer of a model that declares no length is taken for the provider's error.** If a body
  without framing is just closed, nothing tells the break from its end, so it is not recorded as `lost`
  (`packages/server/src/durable/models/transport.ts`). It is charged, and the driver asks again after it
  as after a lost one, but for a model of Google's interactions API (`google-ai-ultra`), whose error
  pi-ai does not count among those to retry: the task then fails. A fix would look for the end that each
  provider's stream announces.
- **Two model requests that compare equal can ask the provider for different output limits.** Pi's
  estimate of the tokens a request has left (`utils/estimate.js` of pi-ai) looks at whether the messages
  before an answer are newer than it, and the driver stamps its system message anew for each request.
  `modelRequest` (`packages/driver-inference/src/provider/model-request.ts`) leaves times out, so two
  requests that are deeply equal were given limits of 13,903 and of 16,000 tokens in a review. Only a
  request that is really sent is affected, never a saved answer. A fix would give the system message one
  time for the whole turn.
- **A body in raw deflate fails its call.** `Content-Encoding: deflate` names the zlib format, and the
  decoder of the client that the drivers send with (`packages/connections/src/send/decoding.ts`) reads
  only that. A server that answers with a raw deflate stream under this name gets its body refused, and
  the call fails. Node's `fetch` took such a body. The drivers ask for `gzip` alone, so only a server
  that ignores what was asked for answers so. A fix would try the raw form when the zlib header is not
  there.
- **An empty chunked body that names a compression fails its call.** A reply with
  `Content-Encoding: gzip` and no byte of body is taken as empty only when it says
  `Content-Length: 0` (`decoded` in `packages/connections/src/send/decoding.ts`). The same reply in
  chunks is given to the decoder, which refuses an empty stream, and the call fails. A fix would take a
  body without a byte as empty whatever its framing.
- **A first listing of an MCP source that was already stopped still connects.** `list` of a source
  whose signal is aborted before the call (`packages/driver-mcp/src/client/session.ts`) sends
  `initialize` and `notifications/initialized` before it fails. Nothing else is sent, and the
  server keeps a session that is closed with the source. A fix would look at the signal before the
  session is made.
- **A lockfile that is resolved anew gives the inference driver a second copy of pi-ai.** `orval`, a
  development dependency of `packages/api`, brings `@scalar/json-magic` 0.24.7, which asks for
  `undici` 8.14.1. The lockfile keeps 8.12.4 beside it, which is the one that pi-ai is paired with. A
  resolution from nothing also pairs pi-ai with 8.14.1 and installs pi-ai twice for the inference
  driver, once beside the copy of pi-coding-agent. The frozen lockfile that every install here uses
  keeps one. A fix would be an override that gives the workspace one `undici`.

## Server

- **The API's types allow a publish that the server refuses.** `PublishDraftBody` accepts a version
  together with an overlay, and an overlay without its `base`, so such a client compiles and gets a
  `400`. A fix would give the publish of a checkout an operation of its own in
  `packages/api/openapi.yaml`.
- **A refusal can repeat a key that the request chose.** A message names only declared fields, but it
  goes by one list of every name in the API: a secret called `message` shows up as
  `body/secrets/message`. Only the name is repeated, never its value. A fix would follow the schema
  along the path in `packages/server/src/request/refusal.ts`.
- **An optional parameter named like a member of every object would be refused when absent.**
  `packages/server/src/request/values.ts` collects parameters in plain objects, so a missing
  `constructor` reads as a function. No parameter has such a name today. A fix would use objects
  without a prototype.
- **Listing or counting runs reads the summary of every run.** `GET /runs` and `GET /runs/stats`
  filter and count in the server (`packages/server/src/runs/reads.ts`), and the console polls them,
  so both slow down as history grows. A fix would hand the filters and the limit to the run store.
- **A publish that fails late leaves a draft that cannot be published.** If the deployed commit cannot
  be stored after the branch has moved, the answer is `503` and the draft keeps its old base. A pull
  then deploys the commit, and publishing the draft is refused as stale over its own changes, also
  after further edits, until it is rebased onto that commit or discarded. A fix would recognize its
  own commit in `packages/server/src/publish/`.
- **A git command has no time limit.** If one hangs during a publish or a pull, as on a disk that stops
  answering, later ones are refused as busy and settings writes wait, until a restart. A fix would set
  a limit in `packages/catalog/src/git/command.ts` and settle what a write cut short leaves behind.
- **An error that nothing catches ends the server.** There is no handler for an unhandled rejection
  or an uncaught exception, so a stray one ends the process without a log line of the server's own
  form and cuts off the runs under way. A fix would log it and close in order, from
  `packages/server/src/serve/command.ts`.
- **The durable run library leaves three gaps.** In `packages/server/src/durable/`, `start` and `result`
  find a run by its ID alone, also one of another application in the same database; `close` waits
  without limit for a query under way; and the library writes its warnings as plain text, not as JSON
  lines.
- **A durable run whose discovery ran out of time can end as `internal`.** If the discovery of a run's
  sources fails by its timeout and the run's own end is not stored before a close cuts it off, the run
  stays pending, and the next launch finds a failed first step and ends the run as `internal`, not as
  `timeout` (`packages/server/src/durable/journal/saved-steps.ts`). Nothing is called. After such a
  cutoff the timer of the library's own retry can also keep the process alive a little longer. The same
  comes of a discovery that is done while its sealing fails after the cutoff, which takes a fault of the
  encryption (`recordFrame` in `packages/server/src/durable/journal/record.ts`). A fix would save the
  failure of discovery as a sealed record.
- **A durable run that cannot read its stored tasks or saved steps keeps its place in the queue.** It
  waits until the database answers (`packages/server/src/durable/patient-read.ts`), as does one that
  cannot read whether it was marked as interrupted, or save that it was. With as many such runs as the
  queue has places, 10 by default, no other run begins until then. It bites when one of the three tables
  stays locked or too slow to use while the rest of the database works. A fix would give up the place
  while the run waits.
- **A durable run can end for good on a failure of the database that would have passed.** The library
  retries a lost connection only for the kinds it knows. A broken pipe, a host name that does not
  resolve, a socket that is not there, or a statement that the database's `lock_timeout` ends, is an
  error of the run while its time or its saved steps are read or a step is stored. So is one of these,
  or a statement that the database cancels by its own `statement_timeout`, when the run is first asked
  whether it was cancelled (`packages/server/src/durable/workflow.ts`). The other reads of a run and the
  statement that marks an interrupted run are tried again after all of these
  (`packages/server/src/store/failure.ts`), but the mark is not when the database is read-only during a
  failover (`25006`). The run is then stored as failed, or stays pending with nothing evaluating it
  until the next launch when that failure cannot be stored either. At a read this attempt had begun no
  task or tool, but a run with an unanswered call may have made that call before, and is then stored as
  `internal` and not as interrupted. It bites where the database is restarted while it is reached by a
  socket or by a name that stops resolving, where it fails over, or where its role has a statement or
  lock timeout. A fix would try again after these too, as the queries change nothing and the mark is
  written only once.
- **Whoever can write to the database can still steer a durable run.** The run's envelope and records
  are sealed, and its tasks' texts are compared with the envelope
  (`packages/server/src/durable/admission/catalog.ts`). What a run reads live is not protected:
  key-value entries, the settings of connections, and what the library keeps of a run, which is its
  status, its owner, its deadline and the list of its saved steps. A record's seal says which run,
  path, kind, version, position and name it is of, not that the saved steps are all there. So a writer
  can end a run, can have it marked as interrupted by taking some of its steps away, and can take away
  all of them, after which the run starts afresh and its calls are made again. It bites only once
  someone else has write access to the database. A fix would seal a count or a chain of the steps with
  them, and keep the rest where that writer cannot reach it.
- **A change in how a task is written to its row would refuse the runs of unchanged tasks.** A durable
  run is admitted with the SHA-256 of each task's JSON text as admission writes it, and a row that is
  there already stays as it is (`packages/server/src/durable/admission/admit.ts`,
  `packages/server/src/store/task-revisions/store.ts`). Today one revision has one text. A release that
  orders the members of that text differently, or adds one outside what the revision covers, would give
  an unchanged task a new text under its old revision: its row keeps the old text, and every new run
  that reaches the task ends as `internal` when it is prepared. A fix would store a text under its
  digest as well as its revision.
- **Stored task revisions are never deleted.** Admission keeps each revision a run reaches in
  `quasit_task_revisions` (`packages/server/src/store/task-revisions/store.ts`), so the table only
  grows. A fix would delete the revisions no run needs.
- **A durable run is refused for names that a manifest's own depth limit would never let it record.**
  Admission counts the deepest path that a call can have under the host's `maxDepth`
  (`packages/server/src/durable/admission/names.ts`) and ignores a lower one in a manifest. It bites a
  task that binds a name of nearly 50,000 bytes below a manifest whose `maxDepth` is too low for the
  call to be made or recorded there. A fix would carry the manifests' limits along the walk.
- **An input nested deeper than core reads is admitted, or refused for its size.** Core reads 256
  levels. With 257 to 998, admission stores the run's revisions and answers, and core refuses the input
  at launch with "Expected JSON data". From 999 levels on the refusal says that the run or its input
  cannot be recorded in so many bytes, though its size is not the cause, and a few thousand levels
  exhaust the stack as the input is copied, so admission fails with a `RangeError`. A fix would check
  the nesting by core's own rule before `packages/server/src/durable/admission/admit.ts` copies
  anything.
- **An input with a number that is not finite is admitted with `null` in its place.** A number beyond a
  double's range, as `1e400` in a request's JSON, is read as `Infinity`. Core refuses such an input, but
  admission only measures the input's JSON text, where the number stands as `null`
  (`packages/server/src/durable/admission/sizes.ts`), so it stores the run's revisions and answers an
  envelope whose sealed text holds `null` there. A fix would check the input by core's own rule for
  JSON data before admission copies anything, which would settle the nesting above too.
- **Admitting a very large input blocks the server.** Admission copies the input and then writes it out
  twice, on the server's one thread. 64 MiB of one-digit numbers took 4.9 seconds, and the process grew
  from 0.6 to 3.6 GiB. An input of many small values near the bound is the worst; one string of 64 MiB
  held the thread for about a tenth of a second. A fix would bound the input where the request is read,
  well below the journal's ceiling.
- **A check of a durable run's owner that fails for a reason that does not pass ends the run for good.**
  A lost connection or a statement that the database cancels is tried again
  (`packages/server/src/durable/patient-read.ts`). Any other error, such as a table that is missing,
  ends the run as `internal` with a line in the log, though nothing is wrong with the run. The look for
  a request to cancel the run is part of the check. A fix would leave such a run pending.
- **A takeover stops a tool of a durable run only at the run's next check or record.** The library gives
  no signal for it, so a long tool of the old execution goes on until then
  (`packages/server/src/durable/journal/step-stops.ts`). Nothing of it is stored. A local change that
  finds the owner lost stops the attempt at once. A fix would ask for the owner now and then while a
  step is carried out.
- **A request to cancel can be lost to the mark of an interrupted run.** The statement that writes the
  mark (`packages/server/src/durable/interruption/mark.ts`) writes none while a request is not decided,
  but it sees what was committed when it began. A request that is committed while it waits for the lock
  on the run's row is not seen. The run then ends as interrupted and the request is `lost`, as if it had
  come a moment later, or the run is cancelled and keeps the mark beside that. A fix would take the lock
  and look in two statements of one transaction.
- **The gate of a cancelled durable run stays in memory until the runs are launched anew.**
  `runAttempts` in `packages/server/src/durable/cancellation/attempts.ts` keeps every closed gate, as an
  attempt can still come. Each takes one small entry. A fix would forget those of runs that ended long
  ago.
- **Held durable runs decide no request to cancel.** `heldRuns` in `packages/server/src/durable/held.ts`
  starts no pass, so a request waits for the next launch, which begins to decide before any run begins.
  `cancel` works meanwhile, but leaves the cause unknown. The route of the API that stops a run answers
  `recorded` then, without a resolution. A fix would run the pass while the runs are held.
- **An attempt that lost its durable run can log a failure of that run.** When the attempt's evaluation
  had failed before the check found the run cancelled or taken over, or a check of the owner had failed
  for another reason before that, the attempt ends with the earlier error
  (`packages/server/src/durable/host/attempt.ts`). The body throws it as the run's failure and logs it,
  unless the error has a code of the server's own, which is thrown without a line. Nothing is stored:
  the library refuses an outcome from an execution that is not the owner and follows the outcome that is
  stored. A fix would keep the library's error apart from any other that the attempt is stopped with.
- **A source that never ends keeps an attempt at a durable run from ending.** A source that ignores its
  signal goes on after the time that it has to list its tools, over a connection that the attempt holds.
  A call that was stopped holds its connection in the same way until its socket has closed. The run goes
  on without it, but its outcome is stored only once the source has ended
  (`packages/server/src/durable/evaluation.ts`). Until then the run is pending, unless the library
  cancels it because the timeout that it was started with has passed. A run whose tasks ended in time
  may still commit as a success then, however late the source ends and also once the server closes. That
  is meant, since a run ends once it holds nothing any more, and bites only a source without a time of
  its own. A fix would end the connection of such a source by force.
- **The library logs the text of a database error when it tries a query again.** The DBOS SDK writes
  `Database connection failed:` with the message of the error to its own logger, at the level of a
  warning, each time it repeats one of its queries (`retriablePostgresException` in its
  `system_database.js`). The server's own lines keep that text out, since it can name the host, the
  user, the database or a statement. It bites whenever the database is away or a deadlock is met while a
  durable run is hosted. A fix would give the library a logger that drops the text, or keep its level
  above warnings.
- **A durable run can say more than once that it waits for the check of its owner.** A read that
  keeps failing checks the run after each pause, and each of those checks counts its own failures
  (`refuseStopped` in `packages/server/src/durable/patient-read.ts`). When the checks fail long
  enough for the line each time and recover while the read still fails, the log has
  `owner_check_unavailable` once for each try of the read. A fix would count the failures of the
  checks over the whole wait.
- **A query for a durable run's owner goes on after the run has stopped waiting for it.** The library
  tries a query again without a limit when it lost the connection and has no way to end one, so a run
  that ended as `timeout` or was cancelled can leave a query behind
  (`packages/server/src/durable/host/ownership.ts`). It keeps a connection for as long as the database
  is silent, and the close of the server waits for it. A fix would limit the query in the database or
  end its session at the close.
- **A durable run waits for the checks of its owner before its tasks for as long as they take.** Those
  between the reads that a run needs and after its saved steps are read
  (`packages/server/src/durable/evaluation.ts`, `packages/server/src/durable/patient-read.ts`) are not
  bounded by the run's time. It bites when the database falls silent just then: the attempt goes on only
  once it is answered. A fix would bound these reads and checks by the run's time.
- **A check of a durable run's owner that is under way does not end when the server closes.** The DBOS
  SDK tries a query again for as long as the connection fails, and inside a workflow nothing cuts that
  short. So when the database goes away during a check before the run's sources are asked
  (`packages/server/src/durable/patient-read.ts`), the attempt waits past a close until the database is
  back or the process ends. It begins nothing once it has seen the close, and a mark that was made
  stays. A fix would give the wait for a check an end of its own, after which the attempt ends without
  an outcome.
- **Each call that a durable run makes to a connection lists the connection's tools first.** So the tool
  is checked against what was recorded over the very connection that executes it
  (`packages/server/src/durable/discovery/dispatch.ts`). It costs a request, or several where the list
  has pages, for each call to an MCP server; an HTTP connection lists without one. A fix would let calls
  share a list for as long as the connection stays the same.
- **A pause as a durable run's clock is made is taken off the run's time.** The clock reads the
  process's monotonic clock and then the system clock, and counts from the first
  (`packages/server/src/durable/host/clock.ts`). What passes between the two is counted twice, so a
  process that is stopped for 60 ms just there, by the machine or a long collection, ends the run 60 ms
  early. It is never late. A fix would take both samples again when the monotonic clock shows that much
  passed between them.
- **The model grants of a test run rest on what their first user must provide.** `readModelGrants`
  (`packages/server/src/durable/admission/model-grants.ts`) trusts the limits of the run and takes a
  value that was parsed from JSON of a bounded size. A direct caller that gives it another can upset it
  with a `toJSON` that changes the run's limits, or with shared references that its JSON text writes out
  many times over. The server has no such caller. The names of a real request are not bounded before
  their key is made in `allowanceFor`, so a very long one throws a `RangeError`. In a run of saved tasks
  they are bounded by what was saved and by Pi's list of models, so only the host of other durable runs,
  which the server does not open, could meet that. A fix would bound a request's names where it is
  charged, and put the limits of a grant into the API document.
- **The token limit of a model grant holds nothing back for a provider that tells no usage.** A request
  whose tokens are not wholly known is charged as one request and no tokens
  (`packages/server/src/durable/host/model-spend.ts`): one that ends in an error, or whose provider
  reports only zeros. The limit of the run itself counts what an error did report, and nothing where
  nothing is reported, so `maxRequests` can be the only limit on what a test run spends. The tokens of
  requests under way can pass the limit together as well, since they are known only afterwards. A fix
  would give such a request a bound on its tokens, which the store already takes as `boundTokens`.
- **A model request that is stopped after its charge stays charged, though it was not sent.** The charge
  comes once the credentials are read and the connection is ready, and nothing takes it back
  (`packages/server/src/durable/models/gate.ts`). A task or a run that is stopped between the charge and
  the first byte, a check that refuses the request then, and a connection that the provider closes
  meanwhile each cost one request of the grant or the limits. Between the two lies only that check,
  which can be asked again when the database does not answer. A fix would take the charge back in the
  step that records that nothing was sent.
- **No run reaches the reader of a source's tool in a test.** `readOutside` in
  `packages/server/src/durable/discovery/isolated.ts` would run a tool of a source that only reads.
  `packages/server/src/durable/discovery/list.ts` lists no source for a run that is given no way to one,
  as a test run of `openDurableHost` is not, so core fails such a run before its root, or binds a
  stand-in that never asks. A test of saved tasks calls a tool of a source as a live run does, without
  such a reader. The code and its tests in `packages/server/test/durable/discovery/isolated.test.ts`
  cover a path that nothing takes. A fix would remove both, or list the sources that have such a reader.
- **A test of a saved case with very many steps can never pass.** `runTraceReader` reads at most 5,000
  steps or 16 MiB of a run (`packages/server/src/durable/history/inspect/read.ts`), and a test beyond
  that is `incomplete` with the reason `steps`. A review that asks for such a case cannot be finished
  with it. A fix would judge the steps in pages.
- **A case cannot show that a task sends a recorded tool an input that it refuses.** A tool with nothing
  but recorded answers, that the test may not call, is refused before its contract is asked (`hostRun`
  in `packages/core/src/call/dispatch.ts`). So the call counts as a missed answer and the test as
  `incomplete`, though a live run would get the refusal of the contract. A tool without any answer is
  refused alike, as an uncovered call, and so is an answered call beyond a limit of the task, such as
  `maxToolCalls`. It takes a task that makes such a call and goes on without it. With a `mock` for the
  tool the case passes. A fix would look at the input first.
- **A damaged copy of what a test may do can hide the newest test of a case.** `newestTests` in
  `packages/server/src/store/saved/admitted/newest-tests.ts` chooses by the clear copy beside the run,
  and only the chosen one is held to what is sealed. If that copy of the newest test is damaged, a
  review takes the one before it, or finds the results `unavailable` if the copy is no JSON any more. So
  it does if `admitted_at`, which is not sealed, was changed. It takes a changed row. A fix would read
  what is sealed of every test that is newer, and seal the time.
- **A review reads the results of its cases one after another, at every look.** `caseResultsFrom` in
  `packages/server/src/saved/tested/case-results.ts` takes about 12 ms for a small run, so a review of
  thousands of cases takes minutes. Reviews wait for each other, so all others wait as long, and a look
  goes on when whoever asked has left. A read that takes too long also keeps the only reader until it
  ends, and the next review can be refused as `busy` meanwhile. A fix would read several at once, or
  keep the verdict of a run that has ended.
- **A call of a test run with a lost lease and an input that its tool refuses says `lease_lost`.** In a
  real run the tool looks first at an input that fits its schema and says `tool`, such as for a NUL in a
  key (`refuseLost` in `packages/server/src/durable/private/operations.ts`). Both change nothing. A fix
  would look at the input first.
- **A page of durable runs leaves its filters and a run's epoch to whoever first uses it.**
  `readRunPage` (`packages/server/src/durable/history/metadata.ts`) passes the attributes and statuses
  it is asked for to the durable library unchecked. The lists, the statistics and the
  [API](../packages/api/openapi.yaml) over them refuse text that the database cannot hold and ask for
  known statuses alone, so this takes another caller. Such text then fails as if the database were not
  there. A list of more than 65,535 statuses can leave the page never settling: the database refuses the
  statement as a protocol error, which the library takes for a lost connection and tries again without
  end. A run that was queued without an application version has `null` as its epoch where the type says
  `undefined` (`runRecord` in `packages/server/src/durable/records.ts`); the server always queues with
  one. A run whose transaction commits long after it began can appear above a position that a reader has
  passed, and paging on does not show it. A fix would answer `undefined` for an absent epoch.
- **A listing of durable runs that was given up can go on while the database is away.** `inTime` in
  `packages/server/src/api/saved/deadline.ts` ends the answer of a route after 30 seconds, or once its
  caller has left, and no further page is read then. But the durable library repeats a listing whose
  connection was lost until the database is back, and nothing tells it to stop. Requests that come
  meanwhile add up. A fix would end it at the signal of the route with `runWithAbortableDbRetries` of
  the library, as `read-pool.ts` in `packages/server/src/durable/history/` does.
- **A list of runs and their figures tell of every run to whoever may read at all.** `GET /v2/runs`,
  `GET /v2/runs/stats` and `GET /v2/runs/tokens` (`packages/server/src/api/saved/runs.ts`, `figures.ts`)
  do not ask whether the caller may see each run, as `GET /v2/runs/{runId}` does. So somebody who may
  not see a run still learns all that a list has of it, such as its task, its workflow and its status,
  and the tokens of its task. Everybody who is let in may see all. A fix would give all three the right
  to a run.
- **A right that never answers leaves a request open.** `allowed` in
  `packages/server/src/api/saved/answer.ts` asks for the right of a caller before and after each route
  of saved tasks, and waits without a limit. Within the routes of runs these waits have one, and within
  the others, such as those to save and to check, they have none. The rights of today answer at once,
  and a statement of the database has its own limit. It takes a right that asks somebody else. A fix
  would give these questions the same 30 seconds.
- **A list of blocked durable runs reads every run.** Shown as `blocked` are `SUSPENDED` and every
  status that this release of the durable library does not know, and the second cannot be said to the
  database (`packages/server/src/durable/history/summary/selection.ts`). With a long history most
  answers are empty and only say where to go on. The API of saved tasks tells them. A fix would ask for
  all statuses but the seven that are shown as something else, which the library cannot express.
- **The statistics of durable runs miss an old run of an unknown status.** From the first page that
  starts before both windows, `readClassifiedStats`
  (`packages/server/src/durable/history/summary/stats.ts`) asks for the unfinished statuses by name. A
  run with another one, as a newer release of the durable library could have left before it was rolled
  back, is `blocked` in a list and is not counted as active. The API of saved tasks tells them. A fix
  would count the unknown statuses by a query of its own.
- **The statistics of many durable runs are slow, and past a million they fail.** `readClassifiedStats`
  reads every run of the period and of the one before it, a thousand at a time. For `30d` and 300,000
  runs in 60 days that took 3.5 seconds with the database on the same host, and it kept about one
  processor core of the server busy. With more than a million runs the answer is `too_many_runs`. A
  count or a list is answered as `internal` instead if a page ends in a millisecond with more than 1,000
  runs. The API of saved tasks tells them. A fix would count in the database.
- **The links between saved tasks take a binding's pins and expected schemas as JSON data without a
  check.** The execution digest (`packages/server/src/saved/identity/digest.ts`) is of their JSON text,
  so the pins `with: { a: NaN }` and `{ a: Infinity }` give the same one as `{ a: null }`, and `{ a:
undefined }` the same as `{}`. So does an `expected.input` of `{ type: "object", default: NaN }` as
  one with `default: null`. Pins nested 998 levels deep, or an expected schema of 997, the outermost
  object included, are linked, and then `projectSet` (`packages/server/src/saved/link/project.ts`)
  throws `record_invalid` for the whole set and names no task. Of these pins core's `snapshotJson`
  accepts only `{ a: null }` and `{}`; the expected schemas core clones and does not check either. A fix
  would check both by the rule of `snapshotJson` before a task is saved.
- **The links between saved tasks accept connection names that a run refuses, and refuse a kept link
  that carries more than its target.** A set with the connections `a` and `a/b`, or with a connection
  whose name is empty and that no link uses, is linked and projected
  (`packages/server/src/saved/link/names.ts`). A selection of `a/b/c` is then the tool `b/c` of `a`,
  which is how core reads that name, so nothing reaches another target than its own; but core's tool
  registry refuses such a connection once a run lists its tools. And a kept link whose target has a
  member beyond its kind, ID and tool refuses the whole set, since a projected name is compared with all
  of the target (`packages/server/src/saved/link/project.ts`). The check of a saved selection reports
  such a name. A fix would hold a connection's name to the registry's rule where it is saved, and
  compare the three members only.
- **The members of a saved snapshot can change after it was checked.** The tables of saved tasks
  (`packages/server/src/store/saved/schema.ts`) let a task or a case of a snapshot be added, replaced or
  removed later, also of one that is validated and live. The validation then vouches for a set that
  nobody checked, and the digest of the set is no longer its own. The proof of what an admitted run was
  made from finds such a change, as do a later save and a later check. Whoever publishes or runs the
  snapshot by its validation alone does not. Whoever saves a snapshot has to insert it with all its
  members in one transaction, and change none after. A fix would be a trigger that refuses to add,
  replace or remove a member of a snapshot that some validation names.
- **A run whose ID is longer than about 2,600 bytes cannot get a cancellation request.** The index of
  pending requests in `packages/server/src/store/cancellation/store.ts` holds the run's ID beside the
  time of the request, and Postgres refuses an index row over 2,704 bytes. A request for such a run is
  refused by the database and records nothing. The run IDs that the server makes today are 36 characters
  long, and the route that stops a run takes at most 200. A fix would refuse an ID over a stated length
  as `invalid` where the text is checked.
- **A request to cancel a run that is not there stays pending for good.** `reconcileCancellation` in
  `packages/server/src/durable/cancellation/reconcile.ts` decides nothing for a run that the application
  does not have. A request for a run that never began, or whose row somebody else deleted from the
  library, is therefore read by every pass of `keepReconciling`, which closes that run's gate and opens
  two transactions for it each time. A fix would mark such a request `lost` once it is older than a
  stated age.
- **A cancellation that cannot be decided delays the newer ones by ten seconds in every pass.** The pass
  in `packages/server/src/durable/cancellation/pending.ts` decides one request at a time and gives each
  ten seconds. A request whose gate never answers, or whose run is locked by another transaction, takes
  all of them, so that a new request waits ten seconds more for each such request before it. They are
  tried after the others only from the next pass on. Its own run begins nothing meanwhile. It waits, and
  keeps its place in the queue until its time is over, or until the timeout that it was started with if
  it had saved a step. A fix would decide such requests apart from the rest.
- **A cancellation that ran into its limit leaves a statement waiting in the database.** The pass ends
  the connection of a decision at its limit of ten seconds and at a stop, but Postgres notices only once
  the lock that the statement waits for is granted. While another transaction holds the row of a run,
  each try adds a waiting backend, about one every eleven seconds for each host: one run locked under a
  limit of 300 ms went from 3 waiting backends to 11 in 3.25 seconds. A lock held for about eighteen
  minutes would by that count use up 100 connections. The request of the library for a session of its
  own pool also outlasts the stop, and the session is given back once it is served. No decision goes
  wrong: after the unlock the waiting backends go away and the run is as it was. The library ends its
  own idle transactions after 60 seconds, so it takes a lock from elsewhere, such as a transaction that
  an operator left open. Its run waits as long, within its time. The same holds for a decision that
  waits for the workflow's row, and for the passes that give a workflow back
  (`packages/server/src/saved/occupancy/release.ts`). A fix would cancel the backend, or set a
  `lock_timeout` on the decision.
- **Requests to cancel that keep arriving keep the pass from the ones it has to try again.** `passOnce`
  in `packages/server/src/durable/cancellation/pending.ts` tries the requests that failed before only
  after it has read a page that is not full. While every page is full, about 100 new requests in the
  time that 100 are decided, a failed request waits: with a page of one and a new request at each
  decision, 756 others were decided while it was tried once. It stays pending and is not lost. The run
  of a failed request waits as long, within its time, and then ends by that time and not as cancelled:
  as `timeout`, or as `stopped_unknown` if it was taken up again after it had saved a step. A fix would
  try the failed ones after a fixed number of pages.
- **A logger that throws ends the pass that decides cancellations.** `keepReconciling` calls the `log`
  that it was given without a guard, and nothing holds the promise of its loop until the stop. A logger
  that throws ends the pass with an unhandled rejection, which ends a Node process by default. The
  server wraps its own logger in `logSink`, which takes every throw and rejection, so it takes a host
  that passes another one. The same holds for `onDecided`: the pass does not look at what it returns, so
  one that returns a promise which rejects ends the process too, and its type allows such a function.
  `openDurableHost` passes the wrapped logger, and an `onDecided` that cannot fail. A fix would guard
  both calls.
- **An expired lease acquisition that was not released keeps its row until its key is claimed again.**
  A claim in `packages/server/src/store/leases/acquisition.ts` replaces the expired row of a key it
  wins and leaves those of other keys. With one key for each piece of work,
  `quasit_lease_acquisitions` then grows without limit, by a row for each lease that was never
  released. The store behind the lease tools removes the expired rows of other keys on every claim
  that names a key. A durable run's claims use this table. A fix would have a claim also delete some
  expired rows that it can lock without waiting (`FOR UPDATE SKIP LOCKED`), so that the order in which
  rows are locked stays as it is.
- **A lease claim whose limit is `NaN` or a fraction below its number of keys fails only after its
  keys are locked.** `claimLeases` in `packages/server/src/store/leases/acquisition.ts` takes the
  smaller of the limit and the number of distinct keys, compares it with zero and gives it to the
  database as an integer. `NaN`, and a fraction above zero and below the number of keys, pass that
  comparison, so the keys are locked first and the next statement is then refused as `unavailable`,
  which ends the caller's transaction. Nothing is won. The lease tool's schema asks for a whole
  number, so no call of a task reaches it. A fix would refuse such a limit as `invalid` where the time
  to live is checked.
- **A model request whose path is too long for the index is answered `unavailable`.** The primary key of
  `quasit_model_spend` (`packages/server/src/store/spend/schema.ts`) holds the execution's ID and the
  path, and Postgres refuses an index row of more than about 2,700 bytes. The store passes that on as a
  failure of the database, not as an invalid request. Paths are short positions, so it takes a wrong
  caller. A fix would bound the lengths before the insert.
- **A run that is opened while a poll hands off to it, without the caller's lock: the hand-off is
  answered `unavailable`.** The store (`packages/server/src/store/occupancy`) relies on its caller's
  lock on the workflow. Without that lock an `open` of a run and a `handOff` to the same run can both
  insert its queued segment, and the hand-off fails on the primary key: its transaction is aborted with
  the database's error. Other pairs of calls find what was recorded or are refused as `invalid`. Nothing
  is recorded twice. Its two callers, the decisions of a poll and of a slot of a schedule, hold the
  lock. `ON CONFLICT DO NOTHING` on the move is no fix by itself, since the poll would be ended though
  no run was queued for it. A fix must leave the poll open when nothing is inserted.
- **A run whose row somebody else deletes from the library is never released or deleted.** What gives a
  workflow back (`packages/server/src/saved/occupancy/release.ts`) and what deletes old runs
  (`packages/server/src/store/saved/admitted/expired.ts`) look only at runs that the library still has.
  `keepExpiring` marks a run before the library deletes it, and only once its place in its workflow is
  closed. If the row goes in any other way, no later run enters the workflow while the run has its
  place, and its admission stays with the activation that it names. Nothing in the server deletes such a
  row. A fix would also look for admissions of which the library has nothing.
- **A run that the library never lets go is tried again every minute for good.** `keepExpiring` in
  `packages/server/src/saved/expiry/expiring.ts` asks the library again for each marked run of which it
  still finds a row, and looks again at each whose row another session keeps locked. The log says it
  once for each start. Such a run is in no list once the library's own row of it is gone. Nothing is
  known to leave such rows. A fix would wait longer after each attempt.
- **A lock that comes at the wrong moment holds up the deletion of old runs.** `heldRuns` in
  `packages/server/src/store/saved/admitted/expired.ts` asks which rows of the library are locked. One
  that is locked after the answer, or a row of another table of the library, still has the library wait.
  A request to cancel an old run takes such a lock for a moment before it sees that the run has ended.
  An admission that is locked holds up the step that marks runs in the same way (`planNext` in
  `packages/server/src/saved/expiry/expiring.ts`). If a lock is not let go within 30 seconds, the pass
  ends, for the other runs too, and begins again after a minute. The library goes on waiting with one of
  its sessions and holds that batch, which later tries pass over. Each other batch that meets a lock
  keeps one more. It takes a transaction that hangs. A fix would need a limit on the library's own
  statements, and would pass over admissions that are locked.
- **A run that is admitted under the ID of a deleted one is a new run.** Nothing remembers the IDs of
  deleted runs (`packages/server/src/store/saved/admitted/expired.ts`). The triggers and the commands
  keep their own record of what they started, so only a caller that admits a run directly and repeats an
  ID after 61 days could start it twice. Nothing does. The new run would also find what the old one
  spent, and its first requests to models would be refused as made already. A fix would keep the IDs in
  a table of their own, from then on.
- **What runs spent is never deleted.** `quasit_model_spend`
  (`packages/server/src/store/spend/schema.ts`) has a row for each request to a model and keeps it after
  `keepExpiring` has deleted the run. The statistics of tokens add up at most the last eight days of
  them, by an index. The sources of polls leave such rows too. A fix would delete the rows that are
  older and whose run is gone or never was.
- **A close of the deletion of old runs can take half a minute.** `close` of `keepExpiring`
  (`packages/server/src/saved/expiry/expiring.ts`) waits for the step that is under way, which may take
  up to 30 seconds while the database does not answer or the library is slow. What the library was given
  goes on after that. A fix would end the step on a close.
- **A server that takes over while the one before still acts gives back workflows too early.**
  `takeOver` in `packages/server/src/saved/occupancy/take-over.ts` takes it that nothing of an earlier
  process goes on. It ends the place of each run that has ended, and of each unfinished run of another
  epoch. The lock of the database keeps a second server out. But one that has lost its lock needs about
  20 seconds only to notice, and then has to stop. Until then its runs still act, while the next run of
  the same workflow starts beside them. So two runs of one workflow can act outside at once, and send a
  letter twice, say. That takes a lost connection and another server that starts at once. `takeOver`
  also does not write in the session that has the lock, so a launch that loses the lock meanwhile can
  still give a run its workflow back after the next server ended it. That workflow then stays busy until
  the next launch, or until that run is cancelled. A fix would end the old process after a time of its
  own, have the new server wait for as long, and write in the session that has the lock.
- **A workflow whose place was given back while the clock of the database was ahead stays busy until
  that time.** `giveBack` in `packages/server/src/saved/occupancy/place.ts` ends a place at the time of
  the database, and a place that began before now and ends after it still counts (`findBlocker` in
  `packages/server/src/store/occupancy/statements.ts`). So if a run begins, the clock goes ahead by an
  hour, the run ends and the clock is set back, no run of the workflow starts for an hour. One that
  allows overlap is held up only by a place in which a run waited, or stopped after it was cancelled. A
  fix would count only places without an end for what starts now.
- **A run that is cancelled while the runs are held keeps its workflow busy until the next launch.**
  What gives a workflow back once its run has ended (`packages/server/src/saved/occupancy/release.ts`)
  is part of a launch, and a launch that holds the runs has none of it. Until the next launch, a start
  that somebody asks for is refused as busy, and a time of its schedule is decided as busy and does not
  come back. Nothing is carried out before that launch anyway. A fix would look for ended runs while the
  runs are held too.
- **A run that was asked to cancel before its entry still loads its tasks.** The entry finds the request
  and does not enter the run, but lets it go on to where a request is decided. So its tasks are loaded
  for nothing. If they cannot be loaded, it ends by that failure, and the request is recorded as `lost`.
  Nothing of a task is carried out either way. A fix would end the run as cancelled at its entry.
- **One damaged place of a run keeps every saved run from starting.** `takeOver` in
  `packages/server/src/saved/occupancy/take-over.ts` goes through all open places and stops at the first
  that cannot be read, and the launch fails with it. Nothing of this server writes such a row. Postgres
  does accept `NaN` in `start_at` from whoever writes to the database by hand
  (`packages/server/src/store/occupancy/schema.ts`). A fix would refuse what is not finite in the
  schema, and leave such a place busy, with a line in the log, while the others go on.
- **The entry of a scheduled run does not look at the generation of its timer.** `decideFirstEntry` in
  `packages/server/src/store/schedules/start.ts` finds the recorded start by the run, the workflow and
  the slot. If the generation in that row was changed by hand, the run is still carried out, though its
  ID was made with another generation. Nothing of this server changes a recorded start in that way. A
  fix would work out the ID from the row with `scheduledRunId` and refuse a run that has another.
- **A run whose place was given back without an answer leaves its ID in memory.** If the commit in
  `packages/server/src/saved/occupancy/release.ts` is stored but its answer is lost, and the retry fails
  too, the run stays among those that the log was told of (`failed`). No later pass sees it, so it is
  never taken out. Each such case costs one ID until the server ends. A fix would forget at each pass
  the runs that the read no longer finds.
- **A generation of a run's occupancy that is too large for its column is answered `unavailable`.** The
  store accepts any safe whole number (`validGenerations` in
  `packages/server/src/store/occupancy/segment.ts`), but the column is a Postgres `integer`. `enter`,
  `drain` and `requeue` with 2^31 fail in the database, which aborts the caller's transaction, and
  `drain` fails already at 2^31 − 1, since it also looks for the generation after. Nothing is written. A
  run gets a new generation at each launch that queues it again, so none gets there. A fix would refuse
  a generation above the column's range as `invalid`.
- **A read of a run's sealed argument can keep its place for as long as the library repeats its query.**
  The reader (`packages/server/src/durable/history/input.ts`) frees a place only once the library's call
  has settled, also when its caller has given up. A statement timeout bounds one query, but the DBOS SDK
  repeats a query whose connection was lost, without end and after pauses that grow from about a second
  to about a minute. For as long as that lasts the place stays taken, and with every place taken further
  callers are answered `unavailable`. It takes a client of the library that repeats queries, which the
  one over the pool for sealed arguments does not. To end the connection of a slow query is no fix by
  itself, since the library takes that for a lost connection and repeats the query. A fix must end the
  library's repetition too.
- **A count of an access that is lost from the database begins again at 1.** `requireCounted` in
  `packages/server/src/store/saved/operations/generations.ts` takes a grant that the settings before did
  not have for a new one, and so a missing row for one that never was. If the row of a revoked grant was
  deleted by hand or by damage, the next grant has the count of the first, and terms that were worked
  out before the revocation (`packages/server/src/saved/admit/terms.ts`) are equal to those of today.
  Nothing in the server deletes such a row. A fix would ask the earlier activations whether the grant
  ever was.
- **A damaged argument of a run can be refused by its history and carried out all the same.** The
  library spreads what it decoded of the stored arguments over the function of the run. So a stored set
  of one string, which only a change of the row by hand can make, arrives as one string, while the
  history (`packages/server/src/durable/history/argument.ts`) answers `invalid_shape`. The string still
  has to open as the sealed argument of that run. A fix would read the stored value before the run
  begins.
- **One task that a new check refuses keeps the runs of all others refused that were prepared
  otherwise.** `recheckLive` accepts a check of all live code or none. What a connection is the reason
  for, as of `broken_link`, `incompatible` or `unacknowledged_edge`, ends by itself once one that did
  not answer does, and with the next change of what is live once that is put back or set right. Anything
  else needs an author and other code: a review of the same code is refused as `nothing_changed`, and
  could not be finished with a finding. Until then a run that reaches a task prepared otherwise is
  refused, also one that does not reach the task at fault, unless a check that was accepted earlier is
  of all that it reaches. A fix would accept what was found right task by task.
- **A new check of live code does not judge its workflows.** `recheckLive` compares products and
  bindings, but not whether the input of a workflow still fits the contract that its task has after the
  release. Such a workflow is told only when it is changed, when code is published or when a run of it
  starts. A fix would judge the live workflows as a publication does, and name those newly broken.
- **The choice of a live run's check can read every check accepted for its publication.**
  `coveringCheck` (`packages/server/src/saved/recheck/covering.ts`) reads the evidence, up to 16 MiB
  each, until one covers the run. There is one for each raise of an ABI since the publication. A fix
  would keep the decoded evidence, which never changes.
- **Some damage to a saved run is told as an outage.** `admissionOf`
  (`packages/server/src/store/saved/admitted/runs.ts`) refuses a row whose clear copy of the selectors
  is not in its form or not that of its columns. `SavedRunReader`
  (`packages/server/src/saved/read/reader.ts`) reads the row before it can say what is damaged, so its
  answer is `unavailable`, as it is for a fault in the reader's own code. Over HTTP the `selection` of
  such a run has the reason `unavailable`, and the source of its tasks is `503`, though to ask again
  never helps. The body of the run ends it as `run_damaged`. Nothing of what the run was made from is
  shown either way. A fix would have the reader answer `damaged` for it.
- **To look at a run with a large input opens all of that input.** `GET /v2/runs/{runId}` and the source
  of a task prove what the run was made from by its sealed argument
  (`packages/server/src/saved/read/reader.ts`), which has the input too. With 60 MiB that took 1.2 to
  2.2 seconds at each look, and with 16 MiB about 0.4. For half of that time or more nothing else goes
  on in the process, so every other request and run waits. Four looks at once at 60 MiB took 7.5 seconds
  together, as when somebody opens the source of several tasks of one run. Over a slow link to the
  database the read of such an argument could pass the limit of its session each time. A fix would seal
  the selectors apart from the input, which is another stored form, or keep what was proven of a run,
  which never changes.
- **The history of a task that seldom changes reads all activations.** `taskChanges` in
  `packages/server/src/store/saved/operations/activations.ts` compares each publication with what was
  live before it until a page is full. With 10,000 publications that took about 90 ms. A fix would store
  with each publication which tasks it changed.
- **A read of what a run was made from goes on after its caller has left.** `SavedRunReader` takes no
  signal, neither for the `selection` of a run nor for the source of a task, so a read that nobody waits
  for keeps its place until it is over, the question of the right after it too. Others can be told `503`
  or get the run without its `selection` meanwhile. A fix would hand it the signal of the route, as the
  tree of a run has it.
- **A slow database can cost a run that was read because its selection is late.** `tellRun` in
  `packages/server/src/api/saved/run.ts` reads the selection after the tree and within the same 30
  seconds. If both together take longer, the answer is `504` and not the run without its `selection`.
  With a limit of 10 seconds for the selection, it takes a tree that needs more than about 20. A fix
  would wait for the selection only as long as there is time left.
- **A check of a test passes though its start will be refused for what the test may do.** A test may ask
  for a tool or a grant that no task of the run leads to, for a tool of a connection that the settings
  do not let it use, for a built-in tool without private state, or for a grant over the limits of a run.
  It is checked and gets evidence. Only `prepareStart` refuses it, as `not_reached`, `no_grant` or
  `no_private_state`, for example (`packages/server/src/saved/admit/terms.ts`). Nothing wrong is
  admitted, but the check is wasted and the author learns of it late. A fix would have `holdSelection`
  ask the same rules with the settings of the context.
- **A lookup of a start asks only whether its sender may start anything.** `receipts.ts` in
  `packages/server/src/api/saved/` asks the `mayStart` of the services, since a receipt keeps nothing of
  what was asked for. Somebody who may no longer start that one task still learns the ID of the run that
  they started, and how the poll stands that they began of a workflow. A fix would ask by the workflow
  or the task that the admission of the run and the row of the poll name.
- **A lookup refuses an ID from before a restore in other words than its command.** The command, sent
  again, answers 409 `restore_epoch`. The lookup of its ID (`receipts.ts` in
  `packages/server/src/api/saved/`) reads the ID with the epoch of now and answers 400 `malformed`.
  Nothing is carried out either way, but the sender does not learn why. There is no restore yet. The fix
  belongs to the change that adds one.
- **A test can pass its check and be too deep to start.** A body may nest 64 deep, and the request of a
  start puts the input of a test deeper than the request of a check does. An input close to that limit
  is checked and then refused as `too_deep`. The same holds for an input close to the limits of bytes or
  values. The sender is told at the start. A fix would measure the input alone, with one limit for both
  requests.
- **The feedback of a draft can be newer than the heads that are told with it.** `draftCheckNow` in
  `packages/server/src/api/saved/checks.ts` reads the feedback after the heads and what is pending, so
  that a check which ends meanwhile is not left out. If the commit of a save and the check after it fall
  between the two reads, the answer has the heads of the draft before, and the feedback says that it is
  not current. The next read is right, unless the same happens again. A fix would read all of it in one
  statement.
- **A check can keep its sender waiting for longer than clients wait.** A request for a check ends with
  its check, which may take 100 seconds and waits for those before it, with the checks of saves in turns
  (`packages/server/src/saved/check/queue.ts`). With eight waiting, the last can take over 25 minutes.
  Before that the tasks are prepared one after the other, for up to 30 seconds each, so a first check of
  many tasks can also take minutes. A client or a proxy with a shorter limit gives up earlier. Nothing
  is lost while the check waits or runs, since the same request sent again joins it, unless the settings
  changed or too many requests are open. One that comes after its end begins a new check.
- **The answers that an exploratory test is given are not compared with the tools they stand for.** The
  check and the start look at their form alone (`packages/server/src/saved/admit/test-scope.ts`). An
  answer that the tool could never give is found only when the run uses it, and one for a target that no
  task of the run binds is never found. A fix would check each one against the contract of its target,
  and refuse one without a target.
- **Nothing reminds of the version of a saved run's argument when a shared part of its schema changes.**
  `savedRunVersion` (`packages/server/src/durable/frames/seal.ts`) has to be raised with any change of
  the schema of `run`, which takes the limits and the tools from the schemas of other frames. If it is
  not, arguments stored before can become unreadable, or be read by another rule. A fix would keep one
  sealed argument as text in a test that opens it.
- **A saved run whose call path has too long names is not refused when it is admitted.**
  `refuseLongNames` (`packages/server/src/durable/discovery/list.ts`) is the only check, and a run that
  binds no connection does not reach it. Such a run begins and then fails at the call that is too deep.
  A fix would ask `overlongCall` when a run of saved tasks is admitted.
- **A saved run keeps what was read of it for as long as it goes on.** Up to 96 MiB is read for one run
  at a time (`packages/server/src/saved/host/prepare.ts`). Its decoded tasks and its argument are then
  held until it ends, with 10 places in the queue of live runs and as many in that of tests. Twenty runs
  of the largest tasks could hold some GiB, which nobody has measured. A fix would share what two runs
  of one version hold, or count the bytes that are held before another run is loaded.
- **A call of a saved run holds every connection of its run.** The lease covers all connections that the
  run may call, not only the one that the call uses (`packages/server/src/saved/host/connections.ts`).
  The connection with an old credential therefore closes only once all such calls have ended. A fix
  would lease the one connection.
- **A test with a live tool fails if its server lacks another tool that the test only answers.** The
  source is then asked for its tools, and one that is missing is an error of the run
  (`packages/server/src/durable/discovery/list.ts`). A fix would bind a stand-in for each tool that is
  only answered.
- **A run whose access is withdrawn before its tools are listed can end as `unavailable`.** That happens
  where the source has to be asked for its tools and no other access of the run to it is left: to a live
  run, and to a test that may really call one of them. Its root task never begins, so it cannot catch
  the error, as it can for one that is withdrawn later
  (`packages/server/src/durable/discovery/list.ts`). Nothing is sent. A fix would bind a stand-in that
  fails once it is called, as a test has for a source that it only answers for.
- **A test of a saved case that had begun gets no mark if its case cannot be read.** The case is read
  before the saved steps (`answeredSteps` in `packages/server/src/durable/interruption/veto.ts`). If
  another process had begun the run, and the database then refuses that one read or the case is damaged,
  the run ends as `internal` or `run_damaged` with a line in the log, but nothing says that a request
  may have been sent. It takes a fault of the database or a changed row. A fix would look for an
  unanswered request first.
- **A saved run that waits for its turn to be read hears of a cancellation only after the read.**
  `readSaved` in `packages/server/src/saved/host/reading.ts` looks at each turn only for a close.
  Nothing of the run is sent. A fix would look for the request to cancel too.
- **A look at the tools can join an asking that hangs.** `sharedAsking` in
  `packages/server/src/server/saved/offered.ts` shares one asking of a connection until it ends, for at
  most 10 seconds. If its server recovers meanwhile, or anything of the connection is changed but its
  address and its account, those who look until then still get what was listed last or `unknown`. So a
  connection that was just put right can look broken for some seconds. The next look asks anew. A fix
  would begin a new asking once the connection was replaced.
- **A look at the tools can make an open review stale.** The context of a check names what each
  connection said last that it has, used by the reviewed tasks or not (`contextsOf` in
  `packages/server/src/server/saved/context.ts`). `GET /v2/tools` learns it too, as the check of a draft
  does. So a review that was made while a connection could not be asked is refused as `stale` once
  somebody looks after its server is back. Nothing is published wrongly, and the next review passes. A
  fix would name only the connections that the reviewed tasks use.
- **A tool whose schema cannot be compiled is offered like any other.** `GET /v2/tools` tells what a
  server lists (`packages/server/src/server/saved/offered.ts`) and compiles nothing. A task that is
  granted such a tool is then refused by its check, which does not tell what is wrong with the schema.
  It takes a schema that the server does not support, which can be valid: another keyword, or more than
  32 KiB. A fix would compile what is listed and tell it beside the tool.
- **A scheduled slot can be refused for something that was just put right.** `slotOf`
  (`packages/server/src/saved/start/slot.ts`) trusts a refusal for as long as the same activation is
  live. A secret that is set, or an accepted new check of live code, lifts a refusal without a new
  activation. If that is committed between the preparation of the run and the decision on its slot,
  usually within milliseconds, the slot is decided as `refused` and its run does not take place. The
  next slot is not affected. A poll whose target is refused in the same way ends as `refused` too, but
  it keeps its cursor, so the next one asks for the same items again. Items that its source has leased
  come only once those leases expire, as after a run that failed. The refusal begins a failure all the
  same. One whose source is refused so is not begun, and is asked for again later. A fix would prepare
  the run once more before it is refused.
- **A scheduled slot that could not be prepared is told only as `late`.** `settleSlot` in
  `packages/server/src/saved/schedules/slot.ts` takes any failure of a preparation or a decision as
  undecided and asks again. If damaged records fail it each time, the log says after 30 seconds that the
  slot was too old, and not why. A fix would keep the code of the last failure for that line.
- **A scheduled slot can be told as `late` after the clock of the database went back.** `decideSlot` in
  `packages/server/src/store/schedules/decide.ts` answers `untimely` for a slot that is too old and for
  one that is 30 seconds ahead or more. If the clock is set back by that much while a slot waits, the
  log says `late`, and the run still starts once its time comes again. A fix would tell the two apart.
- **A scheduled slot can go without a line in the log.** If the answer to the commit of its decision is
  lost, the lock of the server goes with it, and nothing can be decided any more. `settleSlot` in
  `packages/server/src/saved/schedules/slot.ts` then asks every second until the schedules are closed,
  and the log never says what was decided, though `quasit_schedule_decision` does. A time that no look
  reaches within 30 seconds, as while the process slept, is gone without a line as well, and so is a
  slot that waits for a connection while the server closes, if the next server comes too late for it. A
  fix would stop at a lost commit, and compare the last time that was looked at with the schedule.
- **A request ID that was used tells somebody else so.** `findCommand`
  (`packages/server/src/store/saved/receipts/store.ts`) looks for the receipt before it asks whom the
  window of the ID was issued to. An ID of another person is therefore a conflict if it was used, and
  invalid if not. One must know the ID to ask, and nothing else of the other request is shown. Starts
  and changes of saved tasks answer alike. A fix would ask whose window it is first.
- **A run whose ID was used before can find the input of the earlier run.** The library keeps the old
  row of `dbos.workflow_input` and says nothing, and the new run then ends as `run_damaged`, with
  `digest_mismatch` in the log alone. Only an ID that follows from what starts the run can come again,
  as for a schedule or a failure, and only once the earlier run was deleted without its input. What
  deletes old runs proves that the input is gone as well, so that takes a deletion by hand.
- **A JSON body read within limits can differ from its text in ways that `JSON.parse` brings.** The
  reader (`packages/server/src/saved/input/body.ts`) builds its value with `JSON.parse`. Members whose
  names look like whole numbers come first and in numeric order, whatever order they were written in,
  and a number beyond the precision of a double is rounded, or becomes zero. The reader refuses neither,
  and a save refuses only a whole number outside the safe integer range in a pin (`inexact_number`). It
  matters only to a saved task that relies on the order of such names, or on numbers that a double does
  not hold. A fix would refuse such a number, and document the order.
- **A body with too many values is refused only once the value that passes the limit has ended.** A
  number or a word (`true`, `false`, `null`) counts when the tokenizer has seen its end
  (`packages/server/src/saved/input/token-check.ts`). When a chunk ends with such a value, that takes
  a later character that is not white space, so white space after it is read first, up to the limit of
  bytes. A body that stops in the middle of such a value keeps its place until more arrives, the body
  ends or its caller gives up, as any body does that stops. A fix would count a value where it starts.
- **The limits of the body reader are not checked.** `BodyReader`
  (`packages/server/src/saved/input/reader.ts`) takes its limits as they are given: with `active: 0.5`
  it reads one body at a time, and `bytes: NaN` fails with a `RangeError` at the first body. Only code
  sets them. A fix would refuse anything but a whole number that is not negative.
- **The gates keep every change of a dependency while its changes always overlap.** Each closing keeps
  the one before it, so that a rollback can restore it
  (`packages/server/src/saved/install/closing.ts`). A commit lets the earlier ones go. A rollback of
  the latest change does too, unless a change beneath it has no known outcome yet, and a change that
  rolls back beneath a later one stays linked. After 200,000 such rounds the chain held 34 MB. It
  takes changes of one dependency that never stop overlapping. A fix would unlink a change when it
  rolls back.
- **The due time of a schedule is reasoned for times on whole minutes only.** `dueOccurrence` in
  `packages/server/src/triggers/occurrences.ts` asks Croner for one time and takes it for the latest
  that is recent enough, because the times of a schedule are whole minutes of the Unix clock. That is
  untrue in a zone whose offset from UTC had seconds: in `Africa/Monrovia` before 7 January 1972,
  Croner's times fall thirty seconds after the minute. It needs a `now` before that day, as no zone has
  had such an offset since. A fix would refuse a `now` before 1972, or walk Croner's times up to `now`.
- **The generation of a timer is compared as a number.** `isCurrentTimer` in
  `packages/server/src/triggers/occurrences.ts` compares `generation` with `===`. Postgres returns a
  `bigint` column as text, and the text `"3"` is not the number `3`. A caller that passes the row
  unconverted would find no timer current, and no schedule would fire. Nothing calls the function yet.
  A fix would convert the column where the row is read, or take the generation as text.
- **A window for commands can be issued for an epoch that the database cannot hold.**
  `issueCommandWindow` in `packages/server/src/store/saved/receipts/request-id.ts` accepts an epoch of
  up to nineteen digits, and the largest `bigint` is `9223372036854775807`. The epoch comes from a
  `bigint` column, so a correct caller cannot reach this, and no command starts wrongly from it. A fix
  would refuse an epoch beyond that number.
- **A refused principal or operation of a command is not named.**
  `packages/server/src/store/saved/receipts/request-id.ts` and `store.ts` beside it refuse ill-formed
  text through the shared `validText`, whose message is "ID or task name is not valid text". A fix would
  name the field.
- **A failure of a subject whose ID has about 2,700 bytes or more cannot be stored.**
  `quasit_failure_episode` and `quasit_failure_event` in `packages/server/src/store/notices/events.ts`
  have the subject in their primary key. The rule for the name of a connection in
  `packages/connections/src/load-connections.ts` allows a longer ID, and Postgres refuses the index
  entry of one that does not compress (`54000`). The store then answers `unavailable`, and nothing of
  the failure is kept. An ID of 2,600 random bytes was stored. `quasit_notice` has the same key. Saved
  connections and workflows have IDs of at most 200 characters. Only the decisions of a poll and of a
  slot of a schedule and the look at ended runs write the tables, all for saved workflows. A fix would
  bound the ID where a connection is named, or key the tables by a digest of it.
- **A run that is marked as interrupted and then cancelled is not shown as interrupted.** `classify` in
  `packages/server/src/durable/history/summary/classification.ts` reads the mark only on a run that is
  pending or ended with an error. If the library cancels a marked run before it ends, the run is
  `failed` with the cause `timeout` or `stopped_unknown`, in its summary and in its stored failure
  alike. A fix would read the mark before the stop of a cancelled run, unless an operator stopped it.
- **Why a workflow or a connection is broken is not kept.** `recordFailure` in
  `packages/server/src/runs/episodes/subject.ts` keeps only a code that `safeFailure` knows, and the
  codes of these problems, such as `unknown_task` or `unknown_secret`, are not among them. So such a
  failure would be stored as `internal` for good, and its notice would say so. Nothing records a failure
  of these two kinds yet. A fix would add a closed list of the codes for them, and has to come before
  the first change that records one.
- **A failure task whose input schema is made for one exact notice is refused.** The settings refuse it
  as `notices_refused`, since `takesNotices` in
  `packages/server/src/saved/activate/effect/failure-task.ts` tries samples in which every text is the
  same word, and does not see past a `const` or an `enum` of whole notices. A schema that fixes single
  members, or has an `enum` of events, is taken. Nobody is told wrongly: the task cannot be set as the
  failure task. A fix would try the notices that the schema itself names.
- **A failure that is refused while a change is being installed can wait a minute.** `decideNotice`
  answers the blocker `closed` then, and `PendingNotices` in
  `packages/server/src/runs/notices/pending.ts` keeps the failure as blocked until something else is
  live or the minute is over. The log says that it is not told yet, and it is told later. All that are
  decided after it in the same pass wait as long, since it answers for them, and so they do after
  `changed`. A fix would look again soon after blockers that pass by themselves.
- **One change of what is live has each failure that does not fit its notice decided once more.**
  `PendingNotices` in `packages/server/src/runs/notices/pending.ts` takes the blockers
  `notice_mismatch`, `input_refused` and `unrecordable` as those of one notice alone, so none answers
  for the others. Each took about 17 ms, and no other failure is told of meanwhile. It takes many
  failures whose notice the failure task does not accept. Each start of the server does the same. A fix
  would try one of each kind first.
- **What becomes of a failure of the failure task itself depends on what waits before it.** Such a
  failure is never told. But what blocks all failures is asked of the first one alone, and
  `PendingNotices` in `packages/server/src/runs/notices/pending.ts` takes the answer for those after it.
  So one that comes after another that is blocked, in a pass that decides both, as the first one after a
  start, one after an activation and that of each minute, has blockers in `GET /v2/notices`, and is
  logged as not told yet, until the repair, and is decided as `suppressed` then. If another failure task
  is chosen meanwhile, that one tells of it. A fix would look for the failure task first.
- **A failure that waits is logged again after its decision failed.** `#note` in
  `packages/server/src/runs/notices/pending.ts` forgets what blocked a failure when nothing could be
  decided of it, as while the database is away. `blockers` answers nothing for it until it is decided
  again, within a minute, and the log then says once more that it is not told yet, for up to 100
  failures at once. A fix would keep what blocked it beside that it is to be tried again.
- **Failures that come faster than they are decided keep ended runs from being looked at.** A pass of
  `PendingNotices` in `packages/server/src/runs/notices/pending.ts` goes on until no page is left, and
  one decision took about 17 ms. It takes more than about 50 failures in each second that can be told,
  without a pause. A fix would end a pass at the last failure that was there when it began.
- **The log of a failure names its workflow by the ID alone.** `namesOf` in
  `packages/server/src/runs/notices/pending.ts` has the name of the task and not that of the workflow,
  which the notice has. A fix would have `pendingFailures` read it.
- **A listing of the library that never ends stops the telling of failed runs until the next start.**
  `inTime` in `packages/server/src/runs/notices/telling.ts` gives up after five seconds, but
  `boundedReads` keeps the one place until the query has ended. It takes a client whose queries have no
  limit and a connection that dies without a word. The log says once that the ended runs were not read,
  and failures that are stored already are still told. The reads of the client that the server gives it
  end, so this takes another one.
- **A run that is found damaged after its root had ended is told by the code of the damage.** The
  process has to die between the write of the sealed end and that of the library, and what is sealed of
  the run has to be damaged by the time it is taken up again. It is told as `record_unreadable` then,
  though its own code may be known. `seeEndedRuns` in `packages/server/src/runs/episodes/ended-runs.ts`
  goes by the library alone. A fix would read the sealed end of such a run.
- **A run that is resumed at the moment at which its end is looked at is never looked at again.** `see`
  in `packages/server/src/runs/episodes/ended-runs.ts` goes by what was read of the run before its
  transaction. A run that somebody resumes between the two is marked as seen and told of as it was, and
  how it ends then is told to nobody. It takes the library's own `resumeWorkflow`, which this server
  calls nowhere. A fix would read the status in the transaction.
- **A run that cannot be marked as seen is tried every second.** `seeEndedRuns` in
  `packages/server/src/runs/episodes/ended-runs.ts` has no longer pause for a run whose transaction
  always fails. The log is told once, and no other run is held up. Nothing is known that causes it. A
  fix would leave such a run for a minute, as a failure that cannot be decided.
- **A failure whose run is gone cannot be dismissed.** `mayReadRun` says no to an ID that has no run, so
  `dismissNotice` in `packages/server/src/runs/notices/dismiss.ts` answers that there is no such
  failure, though `GET /v2/notices` lists it. It stays listed until the failure task can be told of it
  or there is none. It takes somebody who deletes the run by hand: no run is deleted while nothing is
  decided of its failure. A fix would have the right tell a run that is gone from one that is hidden.
- **The scan for failures that nobody was told of takes longer the more failures are kept.**
  `pendingFailures` in `packages/server/src/store/notices/pending.ts` compares every failure that is
  kept with its decision. With 100,000 failures, of which 10 were pending, one page took 87 ms. What
  tells of failures reads it when one was stored, when something else is live and once a minute, and
  `GET /v2/notices` for each page. What is deleted goes 30 days after it was decided, or with its run. A
  fix would keep an index of those that are pending.
- **The outcome of a failed check shares its coverage with the queue of checks.** In
  `packages/server/src/saved/check/queue.ts` the `execution.scope.coverage` of an outcome is the object
  that the queue keeps for the saves it has not checked, and the worker is handed the same one. The
  types say `readonly`. A caller that casts that away and empties `changed` removes a task from the next
  check. No caller does that. A fix would copy the coverage where it is kept.
- **The author of a draft that cannot be checked is not told why.** The feed in
  `packages/server/src/saved/check/draft/feed.ts` tries a pending check again every 5 minutes for as
  long as the draft waits. That goes for a save whose tasks come to more than 64 MiB, which only a
  smaller draft can help, and for a version that always ends the process that prepares it. The reason
  goes to `onFailure` and not to the draft. A fix would keep the last reason beside the pending check,
  show it, and not repeat what only another save can change. A retry keeps its time when the draft is
  asked for again in between and fails once more, so two attempts can come close together.
- **A server that is killed during a check delays the next feedback by about six minutes.** The
  claim in `packages/server/src/store/saved/validation/attempts.ts` holds for two minutes, and the
  next server is told `busy` until then, so its feed waits for its next turn. An orderly stop leaves
  no claim. A fix would try again when the claim runs out.
- **A database clock that is set back prolongs the claims, the pins and the evidence of checks, and the
  reviews.** All four end by the clock of the database, so each holds for as much longer as it went
  back. Evidence and a review are still bound to their context, so they allow nothing that has changed
  meanwhile. A full fix needs a time that the database cannot set back.
- **A kind of record whose deletion fails each time keeps the kinds after it.** `keepCollecting` in
  `packages/server/src/saved/collection/keep.ts` begins each pass with the evidence of checks, then
  takes snapshots, receipts, failures and polls, and ends at the first failure. The log tells of it
  once. No stored state is known that fails each time. A fix would go on with the next kind.
- **Records that come faster than they are deleted keep the kinds after them.** `keepCollecting` in
  `packages/server/src/saved/collection/keep.ts` deletes one kind until nothing of it is left to go,
  before it begins with the next. One transaction takes 200 pieces of evidence, 3 snapshots, 5,000
  receipts, or 500 failures or polls, and they follow one another without a pause. One record of the
  kind that becomes due during each transaction is enough, which is 7 to 50 in a second, without a
  pause. A fix would take one step of each kind in turn.
- **What is kept lies before what may go.** Each transaction that deletes evidence reads the expired
  rows from the oldest on, and passes those that a run, a review, an activation or an accepted check of
  live code still names (`packages/server/src/store/saved/collect.ts`). With 99,000 that are kept, it
  held the lock of the workspace for 115 to 155 ms, and without statistics for up to 560 ms. There is at
  least one in each hour. A fix would mark the evidence that is kept.
- **The first deletion of very many old polls is slow without statistics.** With 200,000 polls that are
  all due and a table that was never analyzed, each batch of 500 takes about a second
  (`packages/server/src/store/polls/old.ts`). Nobody waits for it, since it takes only the rows of those
  polls. It ends after some minutes, and sooner once Postgres has analyzed the table. A fix would
  analyze the table first.
- **Commands that were sent while the clock of the database was ahead can refuse later ones.** The
  receipt of such a command has a window in the future. If `retireReceipts` in
  `packages/server/src/store/saved/receipts/store.ts` deletes it before the clock is put right, every
  command without a receipt whose window ends by then is `expired`. It takes a clock that is ahead for
  more than a day while commands come and the collection runs. To lower the floor would let a deleted
  command be carried out a second time. A fix would be a command that begins another `restore_epoch`, of
  which no earlier ID is.
- **A clock that is ahead and put right takes reviews, pins and evidence that were still good.**
  `collectEvidence` and `collectSnapshots` in `packages/server/src/store/saved/collect.ts` go by the
  clock of the database. An hour ahead is enough for a review and what was acknowledged in it, and 25
  for the evidence of a check. Whoever worked with it opens the review or runs the check again. A start
  that waited behind the collection with such evidence fails once as `23503` in place of an answer, and
  a publication that had read its review already as `internal`. Nothing is allowed that should not be. A
  fix would be a limit to how far the clock may go between two passes.
- **No test shows that receipts are deleted 5,000 at a time.** Without the `LIMIT` of `retireFinished`
  and `deleteEarlier` in `packages/server/src/store/saved/receipts/store.ts` every test passes.
  Everybody who saves would then wait while a day of receipts goes. Batches of 5,000 and 1 were seen by
  hand. A fix would delete one more than that in a test.
- **Nothing bounds how many reviews one actor opens.** Each opening adds a row to `quasit_review` that
  keeps its snapshot for up to an hour (`packages/server/src/saved/review/open.ts`). A fix would refuse
  an opening while the actor has too many open ones.
- **Each opening of a review looks at every review that was ever published.** `removeExpiredReviews`
  (`packages/server/src/store/saved/reviews/store.ts`) finds the rows by `expires_at`, and a published
  review expires within the hour while its row stays for good. So each opening reads them all, under the
  lock of the workspace: 72 ms with 20,000 of them in one run. Each transaction that deletes evidence or
  snapshots does so too (`packages/server/src/store/saved/collect.ts`). They delete all that expired
  without a publication at once, which took 160 ms with 100,000, and one for snapshots may also pass
  every snapshot that is kept. A fix would mark the published ones in their row and leave them out.
- **Two looks at one review at the same time can check its candidate twice.** `examineReview`
  (`packages/server/src/saved/review/examine.ts`) reads the review before it compares what the candidate
  changes. If another look finishes the review in between, this one still checks and answers what the
  other one stored. The evidence that it found stays without a review until a day after it expired. A
  fix would read the review again before the check.
- **A decision on a review reads its whole basis under the lock.** To publish, to accept what the review
  requires and to send the command of an opening again each call `readReview`
  (`packages/server/src/store/saved/reviews/store.ts`), which fetches the bytes of the basis while it
  holds the lock of the workspace. That is up to 16 MiB, for which every other decision waits. A
  publication does so twice, before its gates close and after. A fix would leave the bytes out there.
- **A look at a review can say that it is finished just after it was used.** `examineReview`
  (`packages/server/src/saved/review/examine.ts`) does not read the review again once it has found it
  finished. If it becomes live during that look, the answer is out of date. The next look names the
  activation, and a second command is a conflict. A fix would read the review once more before it
  answers.
- **A review can leave out what was blocked before while its candidate breaks much.** At most ten
  reasons are told of one workflow, and `blockedBefore` in
  `packages/server/src/saved/review/workflows.ts` takes the new ones out of these ten. So an old reason
  after ten new ones is not shown until the new ones are put right. The review is not finished before
  that. A fix would take them out before the list is cut.
- **After a check that took too long, the next one can fail too.** A check that passes its time limit
  counts as timed out, but the process can still be working on it
  (`packages/server/src/saved/check/run/runner.ts`). Until that ends, the check of another selection is
  `unavailable` or `busy`. A check that was still reading then can also go on to list contracts and to
  start that process, even once the server is closing. What it finds is dropped. A fix would end the
  reading and the process with the check.
- **Every version of a snapshot is read on the thread of the server, and its cases without a
  limit.** `storedCalls` (`packages/server/src/saved/check/read/selection.ts`) decodes every task,
  and `packages/server/src/store/saved/validation/membership.ts` reads every case for its name,
  whatever the scope. The tasks may come to 64 MiB. The bytes of the cases have no limit but that of
  each one and the 10,000 members, so a snapshot with many large ones keeps the server busy before
  the limit on what a check reads applies. A fix would count their bytes with those of the tasks.
- **Who asks for a check while the server stops can be told of a closing database.** The close in
  `packages/server/src/saved/check/open.ts` waits for the check and not for its callers, so the
  stores can close before a caller has looked at its request again, or between its pin and its place
  in the queue. The caller then gets an error and no result, and its pin stays until it expires, an
  hour at most. What the check stored stands. A fix would wait for the callers too.
- **A stop while many tasks are being prepared claims and releases each of those that are left.**
  The loop in `packages/server/src/saved/prepare/attempt/coordinator.ts` goes on after the preparer
  has closed, with two decisions for each task. With 195 tasks left that took 1.5 seconds, so it can
  be a minute for the largest snapshot. A fix would end the loop at the first answer of a closed
  preparer.
- **Feedback in a form that a server does not know leaves the draft without any until its next save.**
  Only an older server that follows a newer one meets it, and nothing has a second form yet
  (`packages/server/src/store/saved/validation/feedback.ts`). A fix would ask for the check again.
- **The tree of a durable run is built by recursion over nested calls.** `invocationNode` and
  `isPending` in `packages/server/src/durable/history/tree/build.ts` call themselves once for each level
  of nesting. A run whose calls nest a thousand or more deep can exceed the stack, and the build then
  throws. The API of saved tasks tells the tree. A fix would walk the calls with a loop.
- **The token totals of a run tree can pass the largest safe integer.** `addCounts` in
  `packages/server/src/durable/history/tree/usage.ts` adds the counts of every attempt as plain numbers.
  A sum beyond `Number.MAX_SAFE_INTEGER` loses precision, and the total still says that it is complete.
  The API of saved tasks tells the tree. A fix would mark such a total incomplete.
- **The tree of a durable run does not say when the call of a tool ended.** The saved result has only
  the time at which its call was issued, so `closeFact` in
  `packages/server/src/durable/history/tree/steps.ts` leaves `finishedAt` out. Every message has the
  time of its request. The API of saved tasks tells the tree. A fix would read the times that the
  library keeps of its steps.
- **The last answer of an agent looks unanswered in the tree of its run.** That an answer was accepted
  is in no saved step, so the last turn that `packages/server/src/durable/history/tree/requests.ts`
  builds ends with the call of `submit_response`. The API of saved tasks tells the tree. A fix would
  have the console take that call as the end.
- **No call of a batch has its `callId` in the tree of a run if one of them was refused before it was
  called.** No saved step says which one that was, so `nameCalls` in
  `packages/server/src/durable/history/tree/requests.ts` names none. The same holds while only some of
  them were made. The API of saved tasks tells the tree. A fix would save the ID that the model gave
  with each call, as a field that older runs do not have.
- **A call that was going to be refused can be marked as one that may have had an effect.** If the
  process ends between such a call and its saved refusal, `canReachOutside` in
  `packages/server/src/durable/history/tree/steps.ts` sees a call without an answer. A change of what
  the server stores that had its turn, but was not committed when the time of its task ended, as while
  it waited for a lock in the database, is marked too, since its saved result does not say whether the
  commit was sent. The mark says too much then and never too little. The API of saved tasks tells the
  tree. A fix would save the refusal with the call, and with the result whether the commit was sent.
- **The key-value store on the lock session reads its clock before its statement has its turn.**
  `postgresKeyValueStore` in `packages/server/src/store/key-values/store.ts` takes the time when its
  own queue starts an operation. On the lock session the statement then waits behind a decision, for
  up to the limit of that decision, so a read can return an entry that expired while it waited.
  Nothing sets a time-to-live through `lockedKeyValues` today. A fix would give the store its turn on
  the session before it reads the clock.
- **An operation of several slow statements can cost the server its lock.** Once an operation of a
  decision has failed or its limit has passed, what it started has the driver's timeout of one
  statement to end, and then the session is given up (`#drain` in
  `packages/server/src/store/lock/decision.ts`). An operation whose statements are each slow after
  that point, such as an enqueue of the DBOS SDK with two slow inserts, runs longer than that though
  nothing is stuck, and the server then stops. Work that throws while an operation of it never ends
  does not start that time: it is held until the limit and then that timeout are over, about ten
  seconds with the defaults, and the session's queue waits behind it. A caller that waits in the
  session's queue has no limit of its own either. A fix would count the bound for each statement of
  the operation, and from a throw of the work.
- **A database URL with an empty `query_timeout` takes away the bound on a statement that is not
  answered.** The parameters of the URL replace the ones that `connectionConfig` in
  `packages/server/src/store/open/postgres.ts` sets, and the driver takes `?query_timeout=` as none.
  The server opens. A statement on the lock session that is never answered, a ROLLBACK included, then
  has no end, and its decision, `lost` and `close()` wait with it. And `answerTimeoutMs` in
  `packages/server/src/store/lock/decision.ts` reads zero, so a decision that passes its limit gives
  up a healthy session at once and the server stops. A value that is no number fails at opening, and a
  URL without the parameter is safe. A fix would refuse a `query_timeout` in the URL that is not a
  positive number when the database is opened.
- **SQL that raises a code of a lost session as an ordinary error costs the server its lock.**
  `leavesSessionUnfit` in `packages/server/src/store/lock/decision.ts` tells a session that the server
  ended by its code (class `57P`, `25P03`, `25P04`), since the driver gives the severity only in the
  server's language. A statement such as `RAISE EXCEPTION USING ERRCODE = '57P01'` fails with the same
  code while the session lives, and the session is given up all the same. Nothing is written wrongly
  and the server stops. No statement of the server raises such a code. A fix would need a severity
  that does not depend on the language, which the driver does not pass on.
- **A lock session that a pooler ends with an unusual code during a close is not reported as lost.** A
  statement outside a decision that fails with a code of class `57P`, or with `25P03` or `25P04`,
  gives the session up where it fails (`leavesSessionUnfit` in
  `packages/server/src/store/lock/decision.ts`). A pooler that ends the session with another code,
  such as `08P01`, fails the statement first, and the driver's event comes after `close()` has stopped
  counting the end as a loss. The write is still reported as failed. Without a close under way the
  loss is reported. A fix would probe the session before the close stops counting.
- **One request to save can hold the server for ten seconds.** Every text of a task or a case is held to
  a bound of its own, a megabyte at most, and what the tools of a task pin is not. 200 replacements in
  one source of a megabyte take 0.7 to 0.8 seconds in one piece (`applyEdits` in
  `packages/server/src/saved/save/edits.ts`, called from `prepareSave`), and 200 sources with one
  replacement each 0.8 to 1.5. Every task that an edit touches has the pins of its tools parsed and
  encoded again, whatever the edit (`decodeTool` and `encodeTool` in
  `packages/server/src/saved/save/link-text.ts`, `taskDigest` and `encodeTask` in
  `packages/server/src/saved/save/authored.ts`): with 200 stored tasks that each pin 48,000 numbers,
  about 613 kB, one request of 200 renames took 10 to 11.5 seconds on a loaded machine, and 200
  replacements beside them 14 to 20. With a description, both schemas and the limits at their bounds as
  well, a rename takes about twice as long as with the source and the options alone: 40 renames took 168
  ms against 87, and 698 against 336 with a wide character in every text. Other requests wait meanwhile.
  A transaction that is open meanwhile would be idle for longer than the five seconds the database gives
  it (`idle_in_transaction_session_timeout` in `packages/server/src/store/open/postgres.ts`), so a save
  must not be prepared inside one while this stands. It takes stored tasks and a request written for it.
  A fix would hold what a task pins to a bound as its other texts are, keep the stored text of pins that
  no edit gives, or give the event loop a turn between edits.
- **A new connection can stop every save until a task is renamed.** A connection can be added with a
  name under which a task of the draft already lies, as `desk` beside a task `desk/report`.
  `refuseReservedNames` in `packages/server/src/saved/save/collisions.ts` then refuses each save as
  `reserved_name`, also one that changes something else, and names neither the task nor a pointer, since
  no edit gave the name. Renaming or removing the task ends it, and a request can do that together with
  its other edits. With several such tasks one request has to do it for all of them, and nothing says
  that there are more. A fix would name the task, or refuse the connection.
- **The codes of what is wrong with a review or a change of the settings are an open string.**
  `Rejection.code` in `packages/api/openapi.yaml` lists them in its description, kept by hand from what
  `packages/server/src/saved/` answers. A code that is added there and not here is not noticed, and a
  generated client cannot switch over them with the compiler's help. A fix would make it an enum that
  the producers are typed by, before the console reads it.
- **That nothing would change is told in two ways.** The opening of a review answers 409 with the reason
  `nothing_changed`, and a change of the settings answers 422 with a rejection of that code
  (`packages/server/src/api/saved/`). A client needs both. A fix would choose one.
- **The workspace tells its reader of two rights alone.** `capabilities` in
  `packages/server/src/api/saved/workspace.ts` says whether the reader may save and check. Whether they
  may start, publish or change the settings they learn only from the 403 of a request. A fix would add
  the three.
- **The most bytes of a run stand in two places.** They are 67,108,864 in `RunLimits` of
  `packages/api/openapi.yaml`, which the settings have for every run, and in `maxRunBytes` in
  `packages/server/src/durable/journal/ceilings.ts`, and nothing compares the two. If one changes alone,
  either a limit is refused that runs could have, or one is saved with which each run is refused.
- **No test sees that a save that was begun and not finished is answered with 202.**
  `packages/server/src/api/saved/saves.ts` answers it so when the receipt of the same request is still
  pending. Such a receipt has tests below the API
  (`packages/server/test/store/saved/receipts/store.test.ts`). A fix would give the route one.
- **A browser without `JSON.rawJSON` cannot send a negative zero.** `packages/api/src/send.ts` takes
  that function to send a negative zero with its sign. Older browsers than Chrome 114 do not have it.
  Where it is missing, sending a negative zero throws, and all else is sent. A fix would be a text of
  its own for that number.
- **A case cannot be moved out of a task that the same request deletes.** `moveCase` to another task
  followed by `deleteTask` of the first is refused as `contradictory` when the case is among the cases
  that the removal names, and is a `caseInventory` conflict when it is not
  (`packages/server/src/saved/commands/parse.ts`, `packages/server/src/saved/save/preconditions.ts`).
  Two requests do it. A fix would take the cases that the request itself moves out of what a removal
  must name.
- **The preconditions of a save tell two spellings of one removal apart.** `preconditionsOf` in
  `packages/server/src/saved/commands/accept.ts` encodes a removal with its names in the order of the
  body, so `{"op", "caseId", "confirm"}` and the same with `confirm` first give different
  preconditions. The bytes of the two requests differ as well, and a retry is compared by those too,
  so a receipt decides as it would anyway. A fix would encode the fields of a removal in one fixed
  order.
- **What a tool pins is kept as a value, not as it was written.** `with` and `expected` of a tool are
  stored from the parsed request (`pinsOf` and `encodePins` in
  `packages/server/src/saved/save/link-text.ts`): names that read as integers come out in numeric order,
  `1e2` is stored as `100` and `1.0` as `1`, a number too small for a double as `0`, and a fraction with
  more digits than a double holds as the nearest double. An integer that would be rounded is refused.
  The request's own bytes are kept exactly for its receipt. A fix would take a pin as text, as the
  options of a task are taken.
- **A save of many large tasks ends at the limit of a decision.** A save writes a new version of every
  member that it changes, each with its source, its options, its description, its two schemas, its
  limits and what its tools pin, so a small request can write hundreds of megabytes in one transaction
  (`insertDraft` in `packages/server/src/store/saved/draft/write.ts`). One request of 42 kB that renames
  200 tasks of about a megabyte each took 3.6 to 4.0 of the 4 seconds that a decision has, on a loaded
  machine. With large pins beside the sources it ended with `timeout`, and again when it was sent again.
  A version with every text at its bound is about 4.1 MiB before its pins, and 40 renames of such tasks
  write 173 MB; at the rate above about 50 of them reach the limit, which is an estimate and was not
  timed. Nothing is stored then, and the session stays usable. Other decisions wait meanwhile. A fix
  would bound the bytes that one save may write, counted by what is written and not by what is sent.
- **A failure of the host inside the schema compiler is stored as a mistake of the author.**
  `compileSchema` in `packages/core/src/schema/compile.ts` counts whatever its compiler throws as
  `invalid`, so the preparation of a task stores `schema_unsupported` for that version and ABI
  (`packages/server/src/saved/prepare/contract.ts`), and the version is not prepared again until the
  ABI is raised. Valid schemas up to the 32 KiB that a schema may have, with as many as 3,400
  properties, all compiled; it was only shown with an error thrown on purpose. A heap that runs out
  ends the process and is told as `unavailable`, as it should be. A fix would tell the compiler's
  refusal of a schema from any other error.
- **An unsupported schema is refused without its place.** A schema that uses what the compiler does
  not take, such as `$ref` or `format`, is refused as `schema_unsupported` with its field
  (`schemaProblem` in `packages/server/src/saved/prepare/contract.ts`) and nothing that says where in
  the schema. No name from a schema is told, since a pasted secret can be one. A fix would give a
  pointer made of positions.
- **The reader of what a tool pins takes texts that no save writes.** `decodeTool` in
  `packages/server/src/saved/save/link-text.ts` parses the stored pins as JSON and checks no more:
  `1e400` is read as infinity, and of a name written twice the last one counts. Only `encodeTool`
  writes these texts, and a save refuses such values, so it takes a row that was changed outside the
  server. A fix would refuse what the encoder cannot have written.
- **The reader of a stored case takes more than a save allows.** `decodeCase` in
  `packages/server/src/saved/save/authored.ts` reads a case with 1,001 fixtures, and a fixture with an
  empty spelling or an empty task ID, all of which a request to save is refused for. Stored cases come
  from such requests alone, so it takes a row that was changed outside the server. A fix would hold
  the reader to the bounds of a save.
- **A number of a save is checked after it became a double.** The body of a request and the limits of a
  task are parsed before their numbers are checked (`SaveRequest` in `packages/api/openapi.yaml`, which
  `packages/server/src/saved/commands/parse.ts` holds it to, and `limitsProblem` in
  `packages/server/src/saved/prepare/contract.ts`). `retain: -1e-500` keeps the fixture at index zero, a
  limit of `-1e-500` is taken as 0, `1.00000000000000001` as 1 and `9007199254740990.6` as
  9007199254740991, where each is no whole number as written. It takes a client that writes such a
  number. A kept fixture is stored as its link and the limits as their text, so nothing wrong is stored.
  A fix would check the number as it was written.
- **Every save reads the content of every case.** The name of a case is only in its content, so
  `readMembers` in `packages/server/src/store/saved/draft/members.ts` reads all cases of the draft and
  of Live, and again each time the save is prepared anew. Finding callers reads up to 32 MB of tasks as
  well. It is outside the lock, but a save slows as the workspace grows. A fix would store the name
  beside the case version, or keep what was read by version ID.
- **One damaged task or case keeps others from being saved.** `saveCoverage` in
  `packages/server/src/saved/save/coverage.ts` reads the links of every task in the draft, and
  `readCaseContents` in `packages/server/src/store/saved/draft/members.ts` reads the form, the name and
  the owner of every case of the draft and of Live (`decodeCaseHead`). A version whose links or whose
  head cannot be read rejects the save with "A saved version cannot be read", without naming it. Damage
  in the rest of a case does not. For a task that stops once the draft holds more than 32 MB to read for
  callers. For a case it never stops, and the save that deletes the damaged case is rejected as well. A
  fix would name the member and let a save that replaces or removes it through. The list of the members
  of a draft reads the same of every case of its page (`namedCases` in
  `packages/server/src/saved/selection/list.ts`), so one damaged case makes that page unreadable. It is
  answered as `internal`, without the place where the next page begins, so the cases after it and all
  tasks cannot be listed either.
- **A stale save can be refused for good where a conflict is the answer.** If preparing a command fails
  with a `SaveRefusal`, `commitSave` in `packages/server/src/saved/save/commit.ts` throws it once the
  selection is confirmed, before any stamp is compared. Live has a case under task `a`, the draft moved
  it to task `b`, and the author sees that. Someone else deletes `a`. The author's discard of the case
  to Live is then refused as `ownerless`, though it was valid on the draft they saw. Nothing is stored.
  A fix would compare the stamps of what the request names before the refusal is thrown.
- **Under steady saves a sender can be told to try again.** After five preparations that other saves
  overtook, `saveDraft` in `packages/server/src/saved/save/save.ts` answers `busy`, and no order is kept
  among those who wait. Nothing is stored and the same request can be sent again. A fix would prepare
  one save at a time.
- **A delete of a snapshot that does not hold the workspace can deadlock with a pin being acquired.**
  `acquirePin` in `packages/server/src/store/saved/validation/pins.ts` locks the workspace and then the
  snapshot. A session that deletes the present draft's snapshot without the lock of the workspace locks
  the snapshot first and then waits for the workspace in its foreign key check, so Postgres ends one of
  the two with `40P01`, which may be the acquisition. Every writer in the tree takes the workspace
  first, and so does the collection, which alone deletes snapshots. A fix is that whatever else deletes
  them does the same.
- **A lifetime of a pin near the largest safe integer is stored a fraction of a millisecond short.**
  `acquirePin` in `packages/server/src/store/saved/validation/pins.ts` accepts any whole number of
  milliseconds, and Postgres turns 9,007,199,254,740,971 of them into an interval 504 microseconds
  shorter. No caller asks for such a lifetime. A fix would refuse lifetimes above a limit that a check
  can need.
- **A database URL can lift the time limits of the reads of sealed arguments.** The database driver lets
  the parameters of a connection string win over the options beside it. A URL with an empty
  `query_timeout=` takes the watchdog from the pool of
  `packages/server/src/durable/history/read-pool.ts`, and with an empty `statement_timeout=` beside it a
  blocked or unanswered read has no end. A large value of either stretches that limit as far.
  `query_timeout=0` does the opposite: the driver takes the text `0` for a limit of about a millisecond,
  and every read fails. The stores' own pool passes its limits in the same way. It takes an operator who
  writes these parameters. A fix would strip or refuse these parameters when the URL is read.
- **A large early value hides the rest of a durable run's trace.** `traceOf` in
  `packages/server/src/durable/history/inspect/trace.ts` shows the saved steps up to the first one that
  is over the limit for opened steps, and `readStored` beside it does the same for stored ones. A run
  whose input is over about 16 MiB shows only its discovery, and the answer says `limit`. The API of
  saved tasks tells it as a tree. A fix would show such a step by its name alone and go on.
- **The steps of a durable run that were saved in an older form are shown as damaged or contradictory.**
  `openStep` in `packages/server/src/durable/interruption/scan.ts` knows one version of the step names
  and one of the frames. A run that is kept from before a change of either would be shown so. No version
  was deployed yet. A fix would keep the older ones for reading.
- **The trace of a durable run is not compared with what the run was admitted with.** `traceOf` in
  `packages/server/src/durable/history/inspect/trace.ts` does not hold the root's task and input to the
  run's sealed argument, nor the end of a cancelled run to its code, nor the receipts of private
  operations to the calls that made them. Nor does it see that what one step says contradicts itself,
  such as a failed result marked as cancelled or a successful private operation in a live call of a test
  run without a receipt. Only a holder of the key could save such steps. A fix would give the reader the
  opened argument and apply the rules of recovery.
- **What the library has stored of a durable run's status is taken as it is by the reader of its
  steps.** `readStored` in `packages/server/src/durable/history/inspect/stored.ts` fetches the name, the
  application and the epoch of the run without a limit before it compares them, and tells a status of
  null as it is, though its type says text. The library writes neither. It takes a database that
  something else has changed. A fix would compare the three in the statement and call a run without a
  status damaged.
- **Only a read by ID is safe on the sessions for sealed arguments.** For any other listing the DBOS SDK
  checks a session out itself and gives it back without an error, also when the watchdog has ended its
  query, so a session with a silent peer would stay in the pool of
  `packages/server/src/durable/history/read-pool.ts`. It does the same for one more query that it makes
  when a read fails with SQLSTATE `40001`, which a read by ID on a primary does not get; that read can
  then take longer than the two limits together. Inside a run the SDK also ignores the signal that keeps
  it from repeating a read. The reader of sealed arguments does neither. The reader of a run's saved
  steps makes no query through the SDK: `readView` takes a session itself and destroys it after any
  failure. Nothing else uses the pool. A fix would have the pool take one ID instead of the library's
  whole filter.
- **Opening the reads of sealed arguments can fail on a database that stops answering.** The DBOS SDK's
  client looks at the schema when it is made. A refused connection passes there, and so does a wrong or
  missing password, which then shows only at the first read. A query that fails or is not answered
  rejects `openSealedReads` in `packages/server/src/durable/history/read-pool.ts`, with every connection
  closed. The server of saved tasks does not start then, and whoever runs it starts it again. A fix
  would make the client at the first read.
- **A read that waits for a session when the pool for sealed arguments closes is not ended by the
  close.** That holds for the read of a run's saved steps too, which uses the same pool. The database
  driver's pool serves no waiting read once it ends, so the read is rejected only at its own connection
  timeout, five seconds by default (`packages/server/src/durable/history/read-pool.ts`). The timer of
  that wait keeps no process alive, so in a process that has nothing else to do the read never settles.
  The server has. A fix would reject the waiting reads when the pool closes.
- **The stores' own pool keeps the socket of a connection attempt that failed.** The database driver's
  pool forgets a session that failed to connect without closing its socket. With a URL that lacks its
  password, 20 reads on the pool of `storesOnPool` (`packages/server/src/store/open/`) left 20 sockets
  open that the pool did not count, until the server gave each up or the pool was closed. A start with
  such a URL is refused before that, since the lock session fails first, so it takes connections that
  begin to fail later, as after a change of the password or at the limit of the server's sessions. The
  pool for sealed arguments destroys such a socket (`sessionsOn` in
  `packages/server/src/durable/history/read-pool.ts`). A fix would give the stores' pool the same
  client.
- **A certificate file in the database URL that cannot be read can end the server while a read waits for
  a session.** The database driver reads the file that `sslrootcert`, `sslcert` or `sslkey` names for
  every new session. When a session fails while a read waits in the pool's queue, the pool makes the
  replacement in a callback in which nothing handles what that read of the file throws, and the process
  ends. It was seen on the pool of `packages/server/src/durable/history/read-pool.ts` with the file
  removed while a third read waited on two sessions, and the driver's own pool, which the stores use
  (`packages/server/src/store/open/`), does the same. Without a waiting read the throw only rejects the
  read. The server gives this pool a session for each place of its readers, but the looks at the state
  of the workflows have no place, so with many of them at once a read can wait there. A fix would read
  such a file once, when a pool is opened, and give every session its content.
- **An answer that the database driver cannot parse ends the server.** A peer that answers the start
  of a session with a kind of authentication the driver does not know, as a server set to GSS does,
  makes the driver throw from the handler of the socket's data, where nothing catches it. Every
  connection of the server to its database has this, the pool for sealed arguments included. It takes
  a peer that does not speak the expected protocol. A fix would have to come from the driver, which
  would report it as an error of the connection.
- **A database URL that can never work leaves the pool for sealed arguments holding what it cannot
  use.** With a port that is no number every read on the pool of
  `packages/server/src/durable/history/read-pool.ts` fails and leaves a socket without a descriptor
  until the close, which then takes its whole second. With a port out of range the pool counts two
  sessions that never connect, for good, and every later read waits out its connection timeout.
  Neither URL could ever work. A fix would refuse such a URL when the pool is opened.
- **A saved step below a call that was refused for another reason than time is not noticed.** Only a
  refusal for time is saved in the open of a call, so an entry or a child under a call that was
  refused for its limit passes the check of a durable run's saved steps
  (`packages/server/src/durable/interruption/tree.ts`). Only a holder of the key could write one. A
  fix would save that a call was refused, whatever the reason.
- **Taking up a durable run costs several queries for each saved step.** The steps are read one at a
  time, each with a check for cancellation and of the owner
  (`packages/server/src/durable/journal/saved-steps.ts`). It bites a run with thousands of steps. A
  fix would read pages bounded by their size.
- **The saved charges and the end of a task's time are compared with nothing when a durable run is
  taken up.** They are authenticated, but a wrong value from the writer itself goes unnoticed
  (`packages/server/src/durable/interruption/history.ts`). The run is finished by its saved end or
  marked as interrupted either way, and nothing is called. A fix would add up the charges against the
  envelope's limits.
- **The server still carries the code that replays saved steps.** `openJournal` and `evaluate()` take
  a map of saved steps that is always empty now, since a durable run with a saved step is never
  evaluated again (`packages/server/src/durable/evaluation.ts`). The size limit is also worked out
  twice, there and in `ceilingsOf`. A fix would remove the map and share the limit.
- **A query for a durable run's saved steps can begin after a close has begun.** `answeredSteps` in
  `packages/server/src/durable/interruption/veto.ts` checks whether the runs are closing before it
  reads the mark and again after the steps, not between the two, so a close that begins while the mark
  is read is followed by one more query. The check after it keeps the run from any outcome, and the
  run stays pending. A fix would ask again before the first query for steps.
- **The decision at take-up does not hold a saved history to every rule of an evaluation.** `CallTree`
  (`packages/server/src/durable/interruption/tree.ts`) refuses a step that is stored before the steps
  it needs, and `rootCheck` (`packages/server/src/durable/interruption/root.ts`) holds the names of
  the root's open and close to the run as it was admitted. Three things that no evaluation writes
  pass: a successful result after an open that says its call was refused for time, an open of the root
  whose body tells another task or input than its name, and calls of one task that are opened in
  another order than their numbers. Each takes a record sealed with the server's key, and the answer
  is the saved end of the root either way. A fix would compare a result with its open, the body of the
  root's open with the envelope, and the numbers of a task's calls with their order.
- **The process that prepares saved tasks is bounded in its heap alone.** `--max-old-space-size` does
  not count buffers, the young generation or the compiler's own code, so the process can hold several
  times its limit: a record of millions of empty arrays took over 800 MiB under a limit of 256
  (`packages/server/src/saved/prepare/worker/process.ts`). On a small host the operating system may then
  end this process, or another. Each start also loads every driver, which takes half a second or more,
  and every version that ends its process costs a new start. A fix would bound the whole process from
  outside, and load only the two task formats.
- **Some mistakes in a source of a saved task are told only as `failed`.** Blocks nested some 700 deep
  overflow the compiler's stack in the process that prepares saved tasks, and a source such as `@secret
export default () => 1` makes the compiler itself throw. The preparation is then `unavailable`, and
  neither the author nor the log learns why (`packages/server/src/saved/prepare/worker/serve.ts`). Near
  the limit of depth the answer depends on how much of its stack the process has left, so one version
  can be prepared at one time and `unavailable` at another. A fix would log the kind of error and refuse
  nesting past a fixed depth.
- **The reader of a prepared task does not check the settings of a model.** `decodeProduct` in
  `packages/server/src/saved/prepare/product.ts` holds the options of an inference task to a model and
  an effort that are text, not to what the format accepts. Bytes that name a model which no
  preparation would accept, with the digest of those bytes, are read as a product. Only who can write
  the stored bytes can make them. A fix would run the format's own check of the options in the reader.
- **An abort of the process that prepares saved tasks is told as memory running out.**
  `packages/server/src/saved/prepare/worker/process.ts` answers `out_of_memory` when the process ends
  by `SIGABRT`, which is how V8 ends it when the heap is used up, but any other abort inside the
  runtime looks the same; a kill by the operating system for lack of memory arrives as `SIGKILL` and
  is told as `exited`. Both are `unavailable`, so nothing wrong is kept with the version. A fix would
  read the reason from what the process writes before it ends.
- **The reader of a prepared task takes the members of its options and of its payload in any order.**
  `decodeProduct` in `packages/server/src/saved/prepare/product.ts` accepts only bytes that
  `encodeProduct` writes for what they say, and the encoder keeps the order of members that it is
  given, as an author writes options in either order and a driver may write its payload. So two byte
  strings that differ only in that order are both read, each under the digest of its own bytes. A fix
  would write the members in one fixed order, which changes what is digested.
- **A failure of the host while a stored task is read is told as damage.** `storedTask` in
  `packages/server/src/saved/prepare/task.ts` answers `damaged` for any error, also one that is no
  fault of the stored bytes, and an overflow of the stack while a product is encoded is told as a
  product that is too large (`encodeJson`, below `encodeProduct`), which is the author's. The
  tokenizer of JSON compiles its patterns at their first use, which fails as an error of syntax when
  the stack is nearly full, and `faultOf` in `packages/server/src/saved/save/diagnostic.ts` takes
  every error of syntax for a fault of the text: well-formed options were answered `malformed` 6 times
  in about 47,500 calls made on the way back from an overflow. Each takes a stack that is nearly used
  up. Nothing is stored for `damaged`, so that passes; the refusal of a product as too large, or of
  options as malformed, is stored as any refusal is, and stays. A fix would know the errors of the
  stored bytes by their type and throw the rest, and count as `malformed` only the error of syntax
  that `JSON.parse` itself throws.
- **Two verdicts on a text rest on the wording of a library's error.** The tokenizer of JSON gives its
  own errors no type, so `packages/server/src/saved/input/token-check.ts` knows them by a message that
  begins with `parser`; reworded, a malformed body or options text would fail as an error of the
  server and not as a refusal. Acorn reports an overflow of its stack as an error of syntax, so
  `packages/driver-typescript/src/task/format.ts` knows it by its whole text; reworded, it would be
  kept as the author's mistake. A test holds each wording. A fix would have to come from the
  libraries.
- **Bytes that are no product can take seconds to refuse, or end a process that has a small heap.**
  `decodeProduct` in `packages/server/src/saved/prepare/product.ts` parses the bytes and encodes what it
  parsed before it compares them, on the server's one thread. Bytes under the limit of 16 MiB whose
  options or payload are an object with millions of members took 0.9 s and 1.8 s to refuse under a heap
  of 256 MiB; a list of eight million numbers took 43 ms. A payload of five million empty objects, 15
  MB, ended the process with that heap inside `JSON.parse`, before any check of what was parsed. Such
  bytes have to be stored beside their own digest, which only who can write the table can do. A fix
  would bound the values while the text is tokenized and before it is parsed, as
  `packages/server/src/saved/input/token-check.ts` does for options.
- **A large workspace of saved tasks cannot be checked, not even a small test in it.** A check answers
  `unavailable` for a snapshot of more than 10,000 tasks and cases or of more than 64 MiB of versions
  (`packages/server/src/saved/check/read/`). The second is asked of every version of the snapshot, since
  what each task calls is read from all of them, so a test of one small task is refused too. A check of
  every task also runs out of its 30 seconds at some thousands of tasks: 4,000 with two calls each did,
  where 1,000 with eight each took 16 seconds. And where the findings are together over 8 MiB, none of
  them is told. A fix would read the calls from the root of a test on, and check a whole workspace in
  parts.
- **A large version of a saved task holds the server while it is decoded.** `storedCalls` and the reader
  of a selection (`packages/server/src/saved/check/read/selection.ts`) decode whole versions on the
  server's one thread: 230 ms for one of 31 MB, each. They give the thread back between versions, not
  within one. The test of the longest pause allows 500 ms and passes without those turns. A fix would
  decode the links alone, or in the process that checks.
- **One source that breaks the compiler leaves a whole selection unchecked.** A type without an end or
  one that takes all memory ends the compiler's thread, and the check is `unavailable` with `timeout` or
  `out_of_memory` (`packages/server/src/saved/check/job.ts`). Nothing tells which task it was, so every
  review of that workspace fails until somebody finds it. This has to be looked at again before a
  publication waits for a review. A fix would name the task that was being compiled.
- **The reads of a check of a saved selection have no time limit together.** Each statement has the one
  of its pool. A database that is slow but not stopped can hold a check past the 45 seconds that the
  limits of the interfaces and of the process add up to, and past the claim of its attempt, which then
  counts for nothing. Nothing is stored wrongly. A fix would give the reads what is left of one time
  limit.
- **A source can turn its own type check off.** With `// @ts-nocheck` a saved task is not held to the
  types of what it calls, so a later change of a task that it calls passes the check although the
  caller no longer fits (`packages/server/src/saved/check/content/types.ts`). Its default export is
  still held to its contract. The check that is served today does the same, and the README says so. A
  fix would report the directive as a finding, under a new version of the checkers.
- **A test of a saved task passes beside a built-in tool that has the task's name.** A test looks for
  ambiguity among the names that it uses, and a built-in tool that nothing calls is not among them
  (`packages/server/src/saved/check/content/names.ts`). A save refuses the name, so the built-in tool
  has to come later, with a new release. A review reports it. A fix would count the root's own name.
- **A finding can quote a name that is also a word of the language.** What an author wrote is taken out
  of the compiler's messages but for the words of TypeScript's own syntax
  (`packages/driver-typescript/src/excerpts.ts`), so `Cannot find name 'override'` keeps a variable of
  that name. Nothing but such a word can be read this way. A fix would blank them in the findings of a
  saved check.
- **A check of a saved selection trusts the code that starts it in two places.** `CheckGrant`
  (`packages/server/src/saved/check/grant.ts`) keeps the caller's subject and does not copy it, and its
  constructor is private only to TypeScript. `reportIn` (`answer.ts` beside it) binds a report to its
  attempt and its members and not to its scope, so the answer to a test would pass for a review of the
  same attempt; each attempt has an ID of its own. And a grant whose calls were never read ends as
  `malformed_answer`, which also replaces a sound process. Each takes a mistake in the server's code.
  A fix would copy the subject, put the scope in the answer and refuse such a grant by name.
- **A failure of the database during the preparation of a saved task costs an attempt.** If reading the
  version, storing its outcome, counting a failure or releasing the claim fails,
  `PreparationCoordinator` (`packages/server/src/saved/prepare/attempt/coordinator.ts`) passes the error
  on and leaves the claim. The version is `busy` for up to a minute and then counts as abandoned, also
  where the answer was one that is not counted, and the other tasks of the call are not tried. A fix
  would release the claim when the lock session still works.
- **A damaged version of a saved task is prepared again each time someone asks.** `damaged`,
  `record_too_large` and `unsupported_abi` release the claim without a count or a delay
  (`packages/server/src/saved/prepare/attempt/coordinator.ts`), so a caller that asks in a loop repeats
  the work. A fix would have whatever schedules preparations remember these answers.
- **A damaged stored product is found only when it is read, and never replaced.** The coordinator of
  preparations answers `prepared` from the stored digest alone. `readProduct` in
  `packages/server/src/store/saved/products/outcomes.ts` then rejects, every time, since an outcome is
  never replaced. It takes a product changed in place in the database. A fix would let an operator
  remove a damaged outcome.
- **A database clock that is set back prolongs a claim on the preparation of a saved task.** Claims
  and delays go by the database's clock (`packages/server/src/store/saved/products/attempts.ts`), so a
  version stays `busy` or waiting for as much longer as the clock went back. A claim that ran out is
  written down as a failure by the first decision that finds it so, and stays one. A claim that no
  decision has found run out holds again once the clock is before its end, and its attempt can then
  still store its outcome, which nobody was told otherwise. One case is left of a claim whose attempt
  was told `stale`: it ran out between the look of a decision and the retire or release in that same
  decision, so the row keeps it until the next decision counts it. That attempt has ended, so the
  version only stays `busy` for longer. Refusing an end that is
  further away than the lease would catch only a clock that went back by more than was left of the
  claim; a full fix needs a time that the database cannot set back.
- **A damaged stored diagnostic keeps the other tasks of a call from being prepared.**
  `PreparationCoordinator.prepare` (`packages/server/src/saved/prepare/attempt/coordinator.ts`) rejects
  when a stored diagnostic cannot be read, as `readProduct` does for a product. The tasks after it in
  the same call are not tried, the error does not name the task, and each later call rejects again. Only
  who can write the table can cause it. A fix would answer `damaged` for that task alone.
- **Deleting a version of a saved task without the lock of the workspace can deadlock with its
  preparation.** The end of an attempt takes the lock of the heads and then writes the rows of its
  version (`packages/server/src/saved/prepare/attempt/decisions.ts`). A deletion that takes the version
  first and waits for those rows ends one of the two transactions with `40P01`, which comes out as an
  error of the server. `collectSnapshots` takes the lock of the workspace first. Any other deletion has
  to as well, as the comment in `packages/server/src/store/saved/products/schema.ts` says.
- **A diagnostic of a preparation is checked as it is encoded, not as the runner gave it.**
  `contentOf` (`packages/server/src/saved/prepare/stored-outcome.ts`) encodes a diagnostic and checks
  what the bytes say. A runner inside the server that gives a pointer that is a date, a column that is
  a number object or a line that is a symbol has a string, a number or nothing stored in its place,
  and the answer is `refused` where it should count as `malformed_answer`. What is stored is a
  diagnostic in form. The process that prepares tasks cannot send such a value, since its answer is
  checked before anything encodes it, and nothing else is a runner but the tests. A fix would check
  the diagnostic before it is encoded.
- **A row with a partly null key to a member of a snapshot keeps the snapshot as a reference would.**
  `unreferencedCondition` in `packages/server/src/store/saved/collect.ts` counts a row as a reference
  when its column for the snapshot's ID is set. With a composite foreign key that does not cascade its
  delete and of which another column is null, Postgres holds no reference, yet the snapshot is not
  collected while that row is there. The admission of a run has such a key, without a case where there
  is none, and its key to the root keeps the snapshot all the same. A fix would require every column of
  the key to be set.
- **A key to evidence by anything but its ID would not keep it.** `readReferences` in
  `packages/server/src/store/saved/collect.ts` reads the foreign keys to `id`, or of a member to its
  `snapshot_id`. A table that referenced `quasit_validation` by another unique key that sets its columns
  to null on a delete would lose what it references. There is no such unique key. A fix would compare by
  the columns of the key itself.
- **A version that something else references when its snapshot is collected can stay for good.**
  `collectSnapshots` in `packages/server/src/store/saved/collect.ts` looks only at the versions of the
  snapshots that it deletes. A version that a row outside any snapshot references at that moment stays,
  and no later collection looks at it again unless another snapshot that is deleted has it. Only the
  outcomes and the attempts of preparing a version reference one directly, and they go with it. A fix
  would also select versions that no member names.
- **A row that kept what came of preparing a version would fail every collection of that version.**
  `collectSnapshots` in `packages/server/src/store/saved/collect.ts` reads the foreign keys to
  snapshots, members and versions, and not those to the rows that go with them. If a table referenced
  `quasit_task_outcome` by a key that restricts the delete, the delete of the version would fail with
  `23503`, and the whole collection would roll back each time. By a key that sets null it would lose its
  reference, and nothing would tell. No table has such a key. A fix would follow the cascading keys and
  count what references their rows.
- **A writer that locks a snapshot, a member or a version before the head can deadlock with a
  collection.** `collectSnapshots` in `packages/server/src/store/saved/collect.ts` locks the row of the
  head, then the tables in the mode of a delete, then the expired pins and attempts at a check, then
  snapshots, their task members and their case members, and last the case versions and task versions
  that it deletes, with what came of preparing these. `collectEvidence` beside it locks the head, the
  table of evidence, the expired reviews and then the evidence. A transaction that holds one of the
  later rows and then asks for the head waits for the collection while the collection waits for it, and
  Postgres ends one of them with `40P01`. The same holds without a row: a transaction that adds a
  foreign key to one of these tables, or builds an index on one, and then asks for the head or adds a
  key to another of them holds a lock of a table that the collection waits for. The start that applies
  the schema of the saved tables holds a lock that no other process shares. Were that schema applied
  while another process collects, a statement of a later version that appended such a table after the
  indexes could fail so; today's schema has none. A fix is that every writer, and every transaction that
  adds a key to these tables, takes the head first.
- **A save of the draft can deadlock with a transaction that adds foreign keys to two of the saved
  tables.** `draftInserts` in `packages/server/src/store/saved/draft/write.ts` inserts task versions,
  then case versions, then the snapshot and its members, and each insert locks its table in the mode
  of a write. Adding a foreign key locks the table it references in a mode that conflicts with that
  one. A transaction that adds a key to one of the later tables and then a key to an earlier one waits
  for the save while the save waits for it, and Postgres ends one of them with `40P01`; a save that is
  ended so answers as unavailable and changes nothing. No statement of the server adds such keys, and
  nothing applies the schema of these tables while a save can run. A fix would have a transaction that
  adds keys to these tables take the row of the head first, as a save does.
- **A request of a durable run can still go out when the run is lost just after its check.** The check
  commits on a connection that is ready, and the request starts in the same turn as the last look at the
  stops of this process (`packages/server/src/durable/discovery/sending/handoff.ts`). A takeover or a
  cancellation that commits between the two is not seen, and that one request goes out after the run has
  ended. A check counts for less than a second, and nothing bounds the time from the last look to the
  first byte. The database and the remote server share no transaction, so only a server that refuses an
  outdated owner could close this.
- **An MCP session of a durable run's connection is not ended at its server.** The driver sends no
  `DELETE` when it closes, so the server keeps the session until its own limit. A fix would send one on
  close, which the guard refuses outside a call today
  (`packages/server/src/durable/discovery/sending/scope.ts`).
- **A server that closes its idle connections ends a durable call whose check takes long.** The request
  waits for its check with its connection reserved and nothing written on it. Node's own server closes
  one some 6 seconds after its last answer, and a check goes on for longer while the database is away.
  The request then fails, although nothing was sent and the database may be back
  (`packages/connections/src/send/exchange.ts`). A fix would take another connection and check again
  there.
- **A process that stalls between the check of a request and the request ends the run as `internal`.** A
  check counts for a second. It is made again while it can still hold, but not once it has passed
  (`packages/server/src/durable/discovery/sending/handoff.ts`). Nothing is sent, but an effect of an
  earlier call stays. A fix would check again there too.
- **A revoked binding or a lost lease interrupts a durable run whose MCP server asks something during a
  call.** The answer to the server, as to a `ping`, is refused and ends the call
  (`packages/server/src/durable/discovery/sending/scope.ts`). Nobody knows then what the server did, so
  the run ends as interrupted. A fix would let such answers go out for as long as the run has its owner.
- **An answer that an MCP server never acknowledges can hold up the end of a durable run.** The
  connection is held until each request has let go of its socket, here for as long as the driver waits
  for the headers, 60 seconds (`packages/server/src/durable/discovery/sending/scope.ts`). A fix would
  give such answers a shorter limit.
- **Many questions from one MCP server still open one socket each.** Only their checks go one after
  another (`packages/server/src/durable/discovery/sending/scope.ts`). A fix would send the answers one
  after another too.
- **A durable run that is stopped for another reason during an unanswered call is not told as
  interrupted.** The run ends by that reason (`packages/server/src/durable/evaluation.ts`), and its
  history alone shows the open call. No such reason was seen in a test. A fix would read the saved steps
  for each such stop.
- **The log does not say that a durable run was interrupted while it went on, nor by what.** Its line is
  that of a run that was taken up and found interrupted (`packages/server/src/durable/evaluation.ts`). A
  fix would add a code.
- **The notification that cancels an MCP call is not part of what its call holds.** It can take up to 5
  seconds, and only the close of the connection waits for it (`packages/driver-mcp`). A fix would count
  it with the call.
- **Some whole answers count as lost, and one that was cut off counts as an answer.** These interrupt a
  durable run although the server answered, and also after a request that only reads: an HTTP body that
  is wrongly encoded, one that only the close of its connection ends, which the driver refuses for every
  call, an HTTP status of 600 or more, an MCP answer of another content type or that is no JSON, and an
  MCP error with a wrongly encoded body. An MCP error without a length counts as an answer, even if it
  was cut off, and so does an HTTP answer or a JSON answer over MCP that grows over the largest size. A
  fix would tell the framing and the content of an answer apart in the drivers.
- **A driver that never tells the end of a request holds its durable run.** The call keeps its
  connection, and the run its place, until each request has told its `ended`
  (`packages/server/src/durable/discovery/sending/scope.ts`). Both drivers of this repository tell it
  once the socket has closed. A fix would bound the wait and give the connection up after it.
- **A durable call that ends while a connection is being made for it gives its place back before the
  socket has closed.** The requests of a call are counted from their check on, which comes after the
  connection and its TLS handshake (`packages/server/src/durable/discovery/sending/scope.ts`). The
  client destroys the socket of the call's own request as soon as the call is stopped. One for an answer
  to an MCP server belongs to the session, so it can stay for up to 10 seconds, also after a call that
  succeeded. Nothing is sent on either, but more connections than allowed can be open meanwhile. A fix
  would tell the host when a driver asks for a connection.
- **A check before a durable call that waits for a row is not ended by the run's time.** `recheck` gives
  its transaction the signal of the call alone
  (`packages/server/src/durable/discovery/sending/recheck.ts`). The signal that core gives a call aborts
  at the deadline too, and so does the one of a discovery, so this bites only a later caller that passes
  another signal. A statement that was ended this way keeps its place in the database's queue for the
  lock, as the entry on a local change that was stopped says. A fix would end the check at the deadline
  by itself.
- **A durable call that waits for its connection does not notice that its run was taken over.** The wait
  in `packages/server/src/durable/discovery/sending/hold.ts` looks at the stop and the time, and not at
  the owner. `recheck` refuses the call once the connection is there, so nothing is sent; the call only
  waits longer, up to its deadline. A fix would ask for the owner in the wait.
- **A poll whose time ran out while its connection was cleaned up ends as superseded.** `carryOutOnce`
  in `packages/server/src/durable/discovery/sending/once.ts` calls its watch for a stop off without
  reading the clock again. With 37 ms left and the process blocked for 50 ms, a poll ended with
  `PollSupersededError` where `timeout` was due. No request began. The source is then not recorded as
  failed, and the next poll goes on from the same cursor. A fix would look for a stop once more before
  the poll is told that it was superseded.
- **A database session that fails to be let go of breaks the change that held it.** `changeOnce` in
  `packages/server/src/durable/changes/transaction.ts` lets its session go without a guard. If
  `release` throws, the caller gets an error that is meant to stay inside the transaction, and after
  an abort a rejection that nobody holds. The pool throws there only for a session that is let go of
  twice, which `endable` rules out, so it takes a fault of the pool. A fix would guard the release.
- **A durable run judges the expiry of a key-value entry by two clocks.** `setLockedEntry` in
  `packages/server/src/store/key-values/change.ts` counts by the database's clock, while `kv/get` and
  `kv/list` compare with the server's. If the two differ, an entry seems to expire early or late by that
  much. A fix would read by the database's clock.
- **A local change of a durable run that was stopped while it waited keeps its locks until its wait
  ends.** `changeOnce` in `packages/server/src/durable/changes/transaction.ts` ends the connection, but
  Postgres notices only once the lock is granted. Nothing is committed, but other changes to the same
  leases or the same entry wait meanwhile. A fix would cancel the backend, or set
  `client_connection_check_interval`.
- **A durable run and a run of the served engine can hold the same lease key.** The first uses
  `quasit_lease_acquisitions` and the second `quasit_leases`, so neither sees the other's claim. The
  server of saved tasks has a database of its own, so it takes one that both servers used. A fix would
  move the served tools to the new table when the engine is switched.
- **A durable run that lost a lease cannot release its others.** Every change of a run checks the leases
  that the run holds first, and a lost one refuses the change with `lease_lost`
  (`packages/server/src/durable/changes/`), a release included. The others then run out by their time. A
  fix would let a release through, or release what is left when the run ends.
- **A local change of a durable run can be committed though its call ends as a timeout.** `changeOnce`
  in `packages/server/src/durable/changes/transaction.ts` gives a commit that was sent a second to be
  confirmed after the time of its task has run out, and core then fails the call as `timeout`
  (`packages/core/src/call/execute-host.ts`), whatever the tool answered. The change is stored, and a
  task that catches the `timeout` and makes the call again makes the change twice. A lease that such a
  claim won stays with the run though no task was told of it: a claim of the same key answers nothing
  for it, and once it has expired every later write of the run fails with `lease_lost`. A reviewer saw
  it with a commit slowed to 3 s under a task with 2.5 s. A `timeout` never says that nothing happened,
  for a call to a connection either, and the server's README says so. A fix that stops the run would
  have to compare the deadline where core does, since core reads the clock and not the signal. The tree
  of a run marks such a call.
- **A run that stored something outside the database is never proven gone.** The library leaves the rows
  of `external_objects` when it deletes a workflow, so `packages/server/src/durable/maintenance/look.ts`
  finds them each time and the workflow is never answered as `gone`. The server configures no external
  store, so there are no such rows today. A fix would have the library's external storage delete the
  objects and their rows first.
- **A deletion waits as long as the library repeats its query.** The library tries a deletion whose
  connection was lost again without an end. The signal given to `deleteWorkflows` in
  `packages/server/src/durable/maintenance/delete.ts` ends only the wait, so the workflows may still be
  deleted later. What deletes old runs accepts that, since the runs stay marked, and gives the library
  only runs whose row nobody holds. A fix would need a limit on the library's own retries.
- **A migration of the library during a deletion can hide rows from the proof.** `lookForRows` in
  `packages/server/src/durable/maintenance/look.ts` compares the tables with those that it knows and
  looks for rows in a second statement. If a later release of the library moves rows out of a known
  table between the two, and its deletion has left them, the workflow is answered as `gone`. The release
  that is pinned moves none. A fix would compare the tables again after the rows and answer `undecided`
  if they differ.
- **A secret that is changed by its route is counted nowhere.** The routes that set and delete a secret,
  and the one that puts the settings with new secrets (`packages/server/src/settings/put-route.ts`),
  write `quasit_secrets` alone (`packages/server/src/store/secrets/`), while a change of the saved
  settings also moves the count of the secret and closes what uses it
  (`packages/server/src/saved/activate/`). The server of saved tasks does not have these routes. A
  secret that the server of a workspace replaced in the same database, which the README rules out, would
  leave connections with the old value, and an admission would not see that the value is another. The
  route would also give back a secret that was deleted, and nobody would check where its connection was
  pointed meanwhile, which a change may do while the secret is missing. The entry goes with these
  routes. Until then a fix would have them move the count, close what uses the secret and check what can
  start again. The routes also take no lock on the workspace, so a secret can be deleted between the
  look at the names of the secrets and the commit of a publication that needs it. They would have to
  take it. They cannot go through `operate` as it is, which takes a new value only for a secret that the
  settings use, and with the account that it is for.
- **Nothing removes old versions of the settings.** Each change of them, but for a secret that is set or
  deleted alone, stores all of them anew, up to 1 MiB, in `quasit_settings_version`, with its evidence
  and its activation. Every one of them is named by an activation, which the history of what was live
  keeps for good. So a fix would first have to give that history an end.
- **A database clock that is set back moves the start of a schedule back.** A change of when a workflow
  fires stores the database's time as `effective_at` in `quasit_workflow_guard`
  (`packages/server/src/store/saved/operations/generations.ts`). After the clock was set back, a later
  change can store an earlier time than the one before it, so that occurrences between the two could be
  made up for that an earlier change had ruled out. The decision of a slot and the preview of the next
  ones read it (`packages/server/src/store/schedules/`). The effect is small, since a slot has to be at
  most 30 seconds old and above every slot that was decided. A fix would store the later of the two.
- **A difference between the clocks of the server and the database counts against the time of a
  scheduled run.** The database's clock decides whether a slot is recent enough, but the library stamps
  the first claim of a run with the clock of the server's process. `decideFirstEntry` in
  `packages/server/src/store/schedules/start.ts` compares that claim with the slot, so a server whose
  clock is more than 30 seconds ahead of the other skips as `late` nearly every scheduled run, all but
  one that it claims before its slot. One that is more than 30 seconds behind can skip them as `early`.
  The entry of a saved run into its workflow asks it too
  (`packages/server/src/saved/occupancy/enter.ts`). A fix would measure the difference at the start of
  the server and report it, or take the time of the claim from the database.
- **A database clock that was ahead once holds a schedule back until that time has come.** A slot is
  decided only if it is above every slot that was decided (`hindrance` in
  `packages/server/src/store/schedules/decide.ts`). So if the clock of the database was a year ahead
  while a slot was decided, and is corrected, every slot of the year between is refused, most often as
  `passed`. `previewSlots` tells that they are held back. Neither a new activation nor `discardSlots`
  lifts it. A fix would be a command that deletes the decisions that are in the future, and lowers a
  `discarded_through` that is. A run that was started for a slot in the future keeps that slot.
- **The decisions of schedules are never deleted.** `quasit_schedule_decision`
  (`packages/server/src/store/schedules/schema.ts`) keeps a row for each timer that a workflow had. A
  fix would delete the decisions up to the answer of `discardSlots`.
- **The first change of the settings after a start compiles the input schema of every workflow.** With
  100 workflows it took 2 seconds here with small schemas and 16 with large ones
  (`packages/server/src/saved/activate/effect/`). The process gives way between two of them, for at most
  0.3 seconds, and later changes take less than one. Its sender waits that long. The first look at the
  state of the workflows after a start also compiles what a start would be given and the schema of each
  source, which no change of the settings did before. With 100 large schemas that took 15 seconds more
  here. It can end with `504` after 30 seconds, but the next look goes on from what was compiled by
  then. What was found holds for a schema with one fixed input, so a change of either is compiled anew,
  and the 20,000 findings that were used last are kept. A fix would store what was found under both.
- **Close to their limit, settings refuse a change that only takes away.** The settings may be up to 1
  MiB (`packages/server/src/saved/activate/settings/`), and some restrictions make them longer: to
  switch a workflow off adds one byte, and to replace `all` by a list of 1,000 long tool names adds 200
  KB. Such a change is answered `settings_too_large`. To remove the workflow or the connection, or to
  leave it no tool, always makes them shorter. A fix would let a restriction go past the limit, and
  later changes start from there.
- **A poll whose decision keeps failing holds its workflow until a server takes the lock again.**
  `decideSettled` in `packages/server/src/saved/polls/decide.ts` tries for 30 seconds and then gives up
  with the line `poll not decided`. The workflow stays busy until `reconcilePolls`, which a server calls
  once it has the lock, and each time at which it was to be polled leaves the line `poll skipped`. A
  database that is away for so long costs the server its lock as well, so what is left is a fault that
  only this decision meets. The items are not lost, since the cursor stays. A fix would try for as long
  as the server has its lock.
- **A source whose request lost its answer fails as `internal`.** `failedWith` in
  `packages/server/src/saved/polls/source.ts` gives a poll only the code of an error, and a request that
  may have been received without an answer has none of its own. So neither the log nor the poll says
  that something may have been sent. A run with such a request is marked as interrupted. A fix would
  give the poll a code for it.
- **The sources of polls and the runs can read saved versions at the same time.** Each of them reads one
  after another, by a queue of its own (`packages/server/src/saved/polls/open.ts`,
  `packages/server/src/saved/host/prepare.ts`), since one reading can take as much memory as the largest
  versions may. Together they can take twice as much. A fix would give both the same queue.
- **Cursors and predecessors keep activations.** Each activation names the one before it
  (`packages/server/src/store/saved/schema.ts`), and a row of `quasit_cursor` names one too
  (`packages/server/src/store/polls/schema.ts`). So all of them stay, each with its snapshot and its
  settings. A fix would let the chain end somewhere, which its keys do not allow now, and then delete
  the activations that nothing else names.
- **A clock of the database that is ahead deletes polls and decided failures too early.**
  `keepCollecting` in `packages/server/src/saved/collection/keep.ts` counts their 30 days by that clock.
  It takes a clock that is ahead by days while a pass runs. What is pending stays, and history is lost.
  If the last poll of a workflow goes, that workflow is polled at once after the next start. With a
  clock that is 30 days ahead, what a poll occupied a moment ago goes too, so a slot of a schedule that
  is decided late can be admitted where it had to be busy. A fix needs a time that the database cannot
  set wrongly.
- **A dismissal of a failure that is deleted at that moment can be answered `unavailable`.**
  `readNotice` in `packages/server/src/store/notices/decided.ts` reads the failure and its decision in
  two statements. If the failure goes between them, it looks pending and the key refuses the new
  decision. Nothing is written, and a retry is answered `unknown`. It takes a new dismissal, 30 days
  after the decision, at that very moment, since one that is sent again is answered from its receipt. A
  fix would read both in one statement.
- **A poll whose command is given a second ID is answered `unavailable`.** Once the first poll has
  ended, `reservePoll` (`packages/server/src/store/polls/`) with the same receipt and another ID fails
  on the unique key of `quasit_poll_attempt`. Nothing is written. `requestPoll` finds the receipt first,
  so only a mistake of another caller leads there. A fix would look for the receipt first and answer the
  poll that it has.
- **The answer to a stop of a poll does not say that one was asked for.** `stopPoll` in
  `packages/server/src/api/saved/polls.ts` answers `running` until the poll has ended, as it does for a
  poll that nobody stopped, and so does `GET /v2/polls/{decisionId}`. A fix would give the status of a
  poll a member for it.
- **Polls by hand are bounded by nothing but one for each workflow.** `requestPoll` in
  `packages/server/src/saved/polls/command/request.ts` begins each at once, beside those of the timers,
  and each takes transactions of the one session that decides. Many requests for one workflow are each
  prepared too before all but one are refused. The sources of all polls, those of timers too, also load
  their tasks one after another while the time of each runs, so some can use it up and fail. It takes
  somebody who asks for very many at once. A fix would have them wait for a place until they are
  reserved, as the polls of timers do.
- **A source whose stream is described by more than 1 MiB has its workflow never polled.**
  `encodeStream` in `packages/server/src/store/polls/encoded.ts` refuses the description, so the
  reservation throws and its caller gets an error in place of a refusal. The timer asks again after ten
  seconds, or after the interval if that is shorter, and each time leaves the line `poll not decided`. A
  fix would answer a refusal of its own.
- **A workflow that cannot be polled is worked out anew every ten seconds.** `asker` in
  `packages/server/src/saved/polls/ask.ts` has a refused poll asked for again that often, or after the
  interval if that is shorter, also while a cursor waits for days until somebody confirms it. Each time
  reads what the source reaches and takes a transaction of the one session that decides. Each refusal
  also has all live workflows read once more. 200 such workflows used about a fifth of a core, and 500
  three quarters. Above that a round takes longer than the ten seconds: beside 1,000 of them, a workflow
  that was due each second was polled each 3. A poll that is refused since something else is live is
  asked for again at once. So changes that come right after each other, each while the next poll is
  prepared, hold up those after it until they stop, a close too. A fix would keep what was worked out
  until something else is live.
- **A workflow that is switched off and on while it is polled can wait a whole interval.** The poll that
  is under way belongs to the timer that was, so nothing that it found starts a run. The new timer is
  due at once, finds the workflow busy with that poll and skips its time
  (`packages/server/src/saved/polls/ask.ts`). Its source is asked again an interval later and finds the
  same again, so nothing is lost. A fix would make the new timer due once the earlier poll has ended.
- **One damaged record fails the state of all workflows.** If the stored stream of a source or the
  evidence of the check of live code cannot be read, `GET /v2/workflows/state` answers `internal` for
  every workflow (`packages/server/src/saved/state/`), and the console shows none. That takes a damaged
  row. A fix would tell it as a blocker of the one workflow.
- **The state of a workflow does not foresee every refusal.**
  `packages/server/src/saved/state/readiness.ts` asks for one run what its start will ask, as far as
  that is known. It does not measure the whole record, so a run that is too large is told as ready until
  its slot or its poll is refused. It leaves the cursor out. So a source whose input requires one is
  told as refused also once it has one, and a source that takes nothing but `settings` is told as ready
  although each poll after the first is refused. It gives every slot the first moment of 2027, so a task
  that takes only other times is told as refused though it runs. What a source will return is not known,
  so a workflow whose polls are refused for their items stays ready. Only the last slot or poll shows
  what really came of it. A fix would measure the record, give the cursor a stand-in and use the time of
  the next slot.
- **The last poll that is told can be an earlier one after the clock of the database was put right.**
  `packages/server/src/store/polls/last.ts` orders polls by when they were reserved. One that was
  reserved while the clock was ahead is told as the last one until the time of that clock has come. The
  polls themselves go on. A fix would count the polls of a workflow.
- **Nothing limits how many reads of the state of workflows there are at once.** Each holds a session of
  the pool that the trees of runs, the results of tests and the notices use too (`workflowsNow` in
  `packages/server/src/saved/state/workflows.ts`, `sealedSessions` in
  `packages/server/src/server/saved/services.ts`). One that waited for a session also reads for a caller
  who has left, before it looks whether somebody still waits. With a fast database that is of no note: a
  tree beside 300 of them took 0.4 seconds. If 12 or more hang on a locked table, other reads wait
  behind them and can answer `503` after 5 seconds. A fix would give them a place, and look before the
  read.
- **One answer about all workflows can tell of a change for some of them only.** What a change of the
  settings keeps shut until it is in effect is looked at anew for each workflow, one after another
  (`workflowsNow` in `packages/server/src/saved/state/workflows.ts`). If it opens or shuts meanwhile, of
  two workflows that it holds for alike one is told as ready and the other not. Each was so when it was
  looked at, a start and a poll look again, and the next look is right. A fix would look at it once for
  the whole answer.
- **The state of many sources that changed is a large answer.** Each of them tells the stream of its
  cursor and the present one, with the accounts and addresses of its connections
  (`packages/server/src/api/saved/wire/workflow.ts`). 200 such workflows on a connection with an address
  of 128 KiB made 52 MB, and to write that kept the process for a quarter of a second. With ordinary
  addresses it is some hundred KiB. A fix would send a digest of each.
- **A choice about a cursor cannot be sent if what it was made about is too large.** The request gives
  back all that was seen of the source, with the stream that the cursor belongs to and the one that is
  there now. Each may have up to 1 MiB, most of it the accounts and addresses of its connections, and a
  whole request may have no more (`bodyReaderLimits` in `packages/server/src/saved/input/reader.ts`). If
  it would be larger, the answer is `413`, and the workflow is not polled until its source or its
  connections are changed back, or are changed so that it fits. A fix would send and compare a digest of
  each stream.
- **A choice that is out of date can be worked out again under the lock.** If something else was
  published while the choice was prepared, `chooseCursor` in `packages/server/src/store/polls/choose.ts`
  has the source read again in the transaction of the one session that decides, before it refuses the
  choice. Other decisions wait for that, and if the read fails, the answer is `503` and not that the
  choice is out of date. The cursor stays as it was. A fix would compare the activation first.
- **Nothing bounds how many sources of polls wait at once.** A timer's poll leaves its place once it is
  reserved (`asker` in `packages/server/src/saved/polls/ask.ts`), so as many sources can wait for
  servers that do not answer as there are polled workflows, for up to 30 minutes each unless the task
  says less. Each holds a worker thread of its own and 12 to 15 MB: 200 of them took the process to 3.4
  GB. The process can run out of memory, which ends every run under way. In a container with 2 GB about
  100 polled workflows whose servers hang together are enough. A decision of its own also follows each
  that ends. 500 that were closed together took 4.5 seconds, and another transaction waited for up to
  1.6 of them. A fix would bound those that wait for the same connection.
- **A poll that cannot be let go holds up those after it when the server starts.** `reconcilePolls` in
  `packages/server/src/store/polls/reconcile.ts` goes through the polls that an earlier server left in
  order, and stops at the first failure. No workflow is polled then, and the server tries again, each
  minute in the end (`packages/server/src/server/saved/polling.ts`). Everything else goes on. No stored
  state is known that fails each time. A fix would go on and tell of the failures together.
- **No test holds most of the constraints on a poll.** The tests pass without the foreign keys from a
  poll to its cursor and its activation in `packages/server/src/store/polls/schema.ts`, without the
  unique index on the running poll of a workflow, without the unique key of the receipt and without the
  check `has_end`. A fix would insert a row against each one.
- **A tool server that is away after a release can cost a schedule its time.** The schedules open once
  the check of the live code has answered, or after about half a minute of failures (`firstChecked` in
  `packages/server/src/server/saved/upkeep.ts`). If a connection is down for longer after a release
  that prepares tasks otherwise, the slots that come due meanwhile are refused for good as
  `not_checked`. The same goes for a first check that takes longer than that. The check is made again
  once the connection answers, and later slots start as they should. A server that died during its own
  first check does the same: what it had claimed is held for up to two minutes, and in two tries the
  schedules opened after 36 seconds and the code was good after 98. A fix would leave a slot waiting
  while its task is only unchecked.
- **A tool server that fails only the question of the check is asked once a minute without end.** The
  server asks a connection for its tools and the check asks again. A server that answers the first and
  fails the second leaves the live code unchecked, so both are repeated each minute
  (`packages/server/src/server/saved/upkeep.ts`). Each try stores its evidence, which is kept for
  about a day. A fix would let the check use the answer that the server has.
- **A tool that was missing when the live code was checked can keep runs refused.** A check that
  misses a tool at a connection that answers is an answer, so the server does not repeat it
  (`packages/server/src/server/saved/upkeep.ts`). If the connection then fails and comes back with the
  tool, nothing wakes the upkeep, and the runs stay refused until the next change of what is live or
  the next start. It takes a release that prepares tasks otherwise and a tool that is away just then.
  A fix would look again when a listing differs.
- **A check that is busy and settings that keep changing hold the schedules back.** Each change of
  what is live begins the looks of the upkeep anew (`wake` in
  `packages/server/src/server/saved/upkeep.ts`), and the schedules open only after the first answer or
  the fourth look. A change every few seconds after the start, while the checks are busy, keeps them
  closed for as long. A fix would count the half minute from the start.
- **The first check after a connection was added can be out of date at once.** The check goes by what
  the server knows of the tools of a connection (`packages/server/src/server/saved/context.ts`), and
  it learns them only after the change that adds it. A publication by a check from before is refused
  with `409`. The next check is right. A fix would ask the connection before the change is told as
  done.
- **A change of the settings right after a connection was added can answer `503`.** The server asks
  the new connection for its tools once the change that adds it has committed. If the answer arrives
  between the check of the next change and its commit, the context of that check is another one
  (`packages/server/src/server/saved/contracts.ts`), and the change is refused as `unavailable` with a
  line in the log. With a tool server that takes 300 ms the first of three changes failed. Another try
  succeeds, and nothing is stored wrongly. A fix would check such a change again by itself.
- **Runs can be launched after the lock is lost while the server opens.** The durable library is
  launched before the opening asks for the lock for the last time
  (`packages/server/src/server/saved/open.ts`). If the lock goes in that time, the records of the
  launch are written beside those of the next server. No run goes on twice, since each asks for its
  owner first. The server before this one does the same. A fix would launch the library only under the
  lock.
- **A close of the server of saved tasks can wait for the database without limit.** The library
  deletes an old run with sessions of its own, which have no limit for a statement, and the end of
  those sessions has none either (`packages/server/src/server/saved/database.ts`). While another
  transaction holds the rows, such as one that an operator left open, the close does not end, though
  the runs have ended by the grace. A fix would give the statements of the library a limit.
- **A deletion of old runs that a close interrupts is finished by the next server.** A close waits for
  the step that is under way and begins no other (`packages/server/src/saved/expiry/expiring.ts`).
  Runs that are marked for deletion then stay until the next start. The lists and figures of runs tell
  of them until they are gone, while a read of one says that it does not exist. A fix would leave
  marked runs out of the lists.
- **Ten slow reads of the API hold up the preparation of runs.** What the API reads and what a run is
  prepared with share one pool of ten sessions (`reads` in
  `packages/server/src/server/saved/database.ts`). A list or a figure of runs has no limit in the
  database, so ten of them over a large history make a run wait before it begins. Its time has not
  begun by then. A fix would give the preparation a pool of its own.
- **The tree of a run reads its listing outside of its place.** The places of the reader bound how
  many runs are decoded at once, but the row of the library is read before one is taken
  (`packages/server/src/durable/history/tree/read.ts`). Many requests at once wait for sessions there
  and not for a place. A fix would take the place first.
- **The generations of the policy and of the permissions are raised by hand.** A check is accepted for
  the generation that the release names (`ofRelease` in
  `packages/server/src/server/saved/context.ts`). A release that changes what a policy allows and
  leaves the number as it was goes on with the old checks. A fix would derive the number from what it
  stands for.
- **The server of saved tasks that starts with another encryption key fails the runs that wait.**
  Nothing stored says which key the database belongs to, so a start with another one
  (`packages/server/src/secrets/installation-keys.ts`) opens all the same. The runs that were queued or
  cut off then cannot be read and end as failed for good, and the secrets of the connections cannot be
  read until the right key is back. It takes an operator who changes the key. A fix would store a value
  sealed with the key when the installation is made and refuse a start that cannot open it, which needs
  no change of what is stored already.
- **Losses of the database in a row hold the runs of saved tasks.** A server that loses its lock ends,
  and its start counts as one that did not last. After two of those within 15 minutes the next one
  carries out no run until somebody steps in, as the README says, though no run was to blame. `/healthz`
  answers `200` meanwhile, and only the log and its `ready` line tell it. A fix would not count a start
  that the loss of the database ended.
- **The last lines of a server that was ended by force can contradict each other.** If whoever reads the
  output is slow, the process waits for it after the forced end
  (`packages/server/src/serve/forced-end.ts`), and the opening or the close that lost can still write
  `ready` or `stopped` meanwhile. The exit status is right. A second signal ends the process at once
  then, and what was not read is lost. A fix would write nothing more after the forced end.
- **A tool that blocks the process keeps the server from ending by force.** The forced end is a timer of
  the same process (`packages/server/src/serve/forced-end.ts`), so code of the server's own tools or of
  a driver that never gives way stops it too. Whoever runs the server has to kill it after a time of its
  own, as the README says. A fix would need a second process.
- **A check of a draft that the close cuts off is logged as an error.** The check is made again by the
  next server, so nothing is lost (`packages/server/src/saved/check/draft/feed.ts`). A fix would say
  nothing once the server closes.
- **While the keys of the proxy cannot be had, each request has them asked for again.**
  `packages/server/src/api/token/check.ts` leaves that to `jose`, whose pause between two reads counts
  from the last one that worked. Requests that come at once share one read. All are answered `503`
  meanwhile. A fix would pause after a read that failed as well.
- **The reasons of refused tokens can fill the log by turns.** `packages/server/src/api/token/log.ts`
  tells a reason once until another one comes, so two callers with different faults have a line for each
  request. It takes a caller who reaches the port beside the proxy, or a proxy that is set up wrongly. A
  fix would tell each reason once in some time.
- **A request with more headers than Node.js takes is refused without a line in the log.** Pomerium puts
  the groups of a person into the token, and with about 300 of them the headers pass the 16 KiB that
  Node.js takes by default. The person gets `431` from every page. The README names the option that
  raises the limit. A fix would be a listener for that error which logs it.
- **A close with about a thousand polls under way leaves some undecided.** Each is stored as `cancelled`
  by itself, in the one session that decides, and the close waits ten seconds
  (`packages/server/src/server/saved/polling.ts`). The next server lets go of the rest, and what their
  sources found comes again. A fix would store them together.
- **A poll can be logged as not decided though its failure was stored.** If the close gives up or the
  lock is lost between the two, `poll ended` with the failure is followed by `poll not decided` in the
  log, since the workflow was not freed (`packages/server/src/saved/polls/carry-out.ts`). The failure
  stays, and the next server frees the workflow. A fix would say in the second line what is left to do.
- **Requests to stop polls can hold up a close while the database is blocked.** While no poll is carried
  out, as with held runs or after a takeover that failed, each request waits for the session that
  decides, and the close waits up to five seconds for each of them, one after another
  (`packages/server/src/saved/polls/`). Four of them took 20 seconds. The process ends by force a minute
  after the grace all the same. A fix would end what waits when the close begins, as it does for the
  polls themselves.

## Console

- **A name of `.` or `..` in a request path is not kept on its route.** The console escapes each
  name with `encodeURIComponent`, which leaves `.` and `..` as they are, and the browser then
  resolves them: a run ID of `..` requests `/` instead of `/runs/..`. It bites an address typed or
  linked with such a name. Escaping cannot fix it; the console would have to refuse those two names
  before it builds a path.
- **A caller's headers are dropped on a `POST` without a body.** The console's sender
  (`packages/web/src/api/client.ts`) sets the content type of such a request in place of the headers
  it was given. No caller passes headers today; one that did would lose them on those requests only.
  A fix would merge the two.
- **A `503` to some settings writes is told as a plain failure.** The change may still have been
  stored, but when a workflow is saved, switched or deleted the console shows only `unavailable`, when
  a connection is deleted it says the delete was refused, and in none of these does it read the
  settings again (`packages/web/src/workflow/config/failed-write.ts`,
  `packages/web/src/workflows/actions.ts`, `packages/web/src/connections/page/remove.ts`). Saving a
  connection already says that the end is not known. A fix would treat a server error like a request
  without an answer, which is read again.
- **Deleting a connection can delete a secret that is in use again.** The console removes the
  connection and then its secret in two requests (`packages/web/src/connections/page/remove.ts`). If
  another window gives the secret to a second connection in between, that one fails until the secret
  is typed again. A fix would have the server delete the secret with the settings write.
- **Some failures show only a code.** When the server sends no message, `describe` in
  `packages/web/src/api/client.ts` shows the bare code, such as `unavailable` or `timeout`. A fix
  would give each code a sentence.
- **The Code tab is too wide for a small window.** Its editor and test panel need about 840 px
  (`packages/web/src/task/code/tab.tsx`), and a window of 1,024 px leaves about 816 px beside the
  open sidebar, so the page scrolls sideways below about 1,080 px. Folding the sidebar avoids it. A
  fix would let the panel shrink or move below the editor.
- **A browser that refuses local storage breaks the console.** `packages/web/src/reads/hooks.ts` and
  `packages/web/src/notifications/` read and write it without catching an error, one of them while
  the page loads. It bites where site data is blocked or storage is full. A fix would fall back to
  memory.
- **The Problems strip can say "No errors." of a task that was not checked.** The server's check
  stops at the first directory that does not load, so while one task does not load, no other is
  checked. A task that loads then says "No errors." whatever its code holds, over a row that counts
  the error elsewhere. A task whose manifest was broken a moment ago says so too, until the task
  list has been read again (`packages/web/test/task/code/problems.test.ts`). A fix would have the
  check name every directory that does not load and check the tasks that do.
- **A refusal over a task that does not load can name the file with its commit.** While the deployed
  commit holds such a task, `GET /files` is refused, and while the draft leaves one or makes one, a
  test that carries its changes is, with the catalog's message,
  `<commit>:tasks/<name>/<file>: <error>`. The Code tabs of every task and of a workflow
  (`packages/web/src/task/code/draft.tsx`,
  `packages/web/src/task/code/published-body.tsx`, `packages/web/src/workflows/workflow-tabs.tsx`)
  and the test panel (`packages/web/src/task/test-panel/store.ts`) show it as it is, where the list
  of tasks names the file alone. The refusal does not say which directory failed, which the page
  needs to word the error. A fix would have the server send that directory with the message.
- **The Problems strip can count an error that was repaired on disk.** While the check stops at
  another directory that does not load, the strip takes a task's own error from the list of tasks.
  On a working tree, a task repaired on disk can show its old error as current from the check's
  answer until the list of tasks is read again, which can be long after. A fix would not take the
  list as current while it is read again, and would read it with the check
  (`packages/web/src/tasks/working.ts`).
- **A long problem runs into the next one in the Problems strip.** The strip has a height of its own
  and its rows may shrink to one line, so once they do not all fit, a problem of two lines is drawn
  over the row below it and neither can be read. It bites a task with one long error and a note or
  two. A fix would keep the rows from shrinking, as the strip scrolls
  (`packages/web/src/task/code/problems-strip.tsx`); the rows of the console's design shrink the same
  way, so that fix departs from it.
- **A description of several lines is edited as one line.** The field in a task's header shows its
  line breaks as spaces, and saving a change writes it so. It bites a description written as a block
  or with line breaks in quotes; the Code tab still edits it as it is. A fix would give such a
  description a field of several lines.
- **A pull while a description is saved can put the older `task.yaml` into the draft.** Saving reads
  Published's files and then writes the changed one. A pull between the two goes unnoticed while the
  draft holds no file: the write does not say which commit its text was read at, the server takes
  it, and the page learns of the new commit only from the answer to that write. The draft then holds
  the earlier commit's `task.yaml` with the new description, and publishing it takes back what the
  pull changed in that file. It bites in the moment between the read and the write
  (`packages/web/src/task/description/save.ts`). A fix would send that commit with the write and have
  the server refuse another.
- **A revert that fails during a save leaves the description changed.** A description is saved, the
  draft is reverted while that write is on its way, the write is accepted and the revert refused,
  as it is while the workspace is busy. The field says the description was not changed; the server's
  draft holds it, and the revert waits to be sent again. A fix would word that case for what is
  stored.
- **A description typed back can close its field over another window's newer one.** A save writes
  nothing when the file, as this window holds the draft, already has the text typed. Another window
  can have stored a newer description since this one read the draft. Typing the older text back and
  saving then closes the field without a request or a word, and the draft keeps the newer one. It
  bites two windows on one task's description. A fix would read the draft before comparing
  (`packages/web/src/task/description/save.ts`).
- **The toast about a description that was not saved can be wrong.** When another commit is deployed
  while a description's field holds text typed and not stored, the field goes and a toast says "The
  description of <task> was not saved." Three cases differ. A save whose answer was lost may have
  stored the text, and the toast says the same. A letter typed and deleted again counts as typed, so
  the toast comes though nothing was lost. And when the new commit has no such task any more, the
  field goes without a toast. Each needs a publish from another window at that moment
  (`packages/web/src/task/description/line.tsx`). A fix would say "may not be saved", compare the
  text with what the field opened with, and speak when the task is gone too.
- **A cancelled replay goes on running on the server.** The API that is served cannot stop a run, so
  cancelling the replay of a saved case in the page only stops watching it. Cancelling and starting
  again several times leaves several runs going at once, and the server has no cap on them. Each keeps
  using the server, and an inference session when its task opens one, until it ends or its own time
  limit ends it. A fix would have the page stop the run by `POST /v2/runs/{runId}/cancel`, which only
  the runs of saved tasks have.
- **Results of cases that are gone are kept for the life of the page.** The page keeps the last
  result of each saved case it ran by the case's path, with the draft's files it was computed on
  (`packages/web/src/cases/results.ts`), also once the case is deleted. What it holds grows with the
  number of different case files run, and a reload empties it. A fix would drop the results whose
  case no listing shows.
- **A saved case cannot be deleted or renamed from the console.** The test panel saves one and the
  Code tab edits its text, also the name shown for it, but neither takes the file away or gives it
  another file name, so one saved by mistake has to be removed in a checkout once it is published. A
  fix would let the draft delete the file, which its overlay already can.
- **A test saved as a case keeps a mock as the answers it gave.** A case of a run holds an answer on
  its recorded input for each call (`packages/catalog/src/case/recording.ts`), so a mock that
  answered any input is saved for the inputs the test saw. After the task changed what it
  asks, where the mock would have answered, a replay refuses a tool and runs a task, a prompt task on
  its model. A fix would save the fixed answer, which a case file can hold.
- **The test panel answers more than a replay of the case it was opened from.** An only answer of a
  target is pinned for any input (`packages/web/src/task/test-panel/case-source.ts`), so that it
  holds while the input is edited, where a replay refuses a tool called with another input than the
  answer names, or runs the task. A task that asks something else can then succeed in the panel and
  fail as a case. A fix would keep the answer's input until the test's input is edited.
- **The console does not say what a saved case leaves out.** A call that failed and was caught has no
  answer in the case, and of two answers to one input only the first is kept.
  `quasit run --save-case` warns of both; the test panel saves without a word
  (`packages/web/src/task/test-panel/save/save.ts`), and the replay may then end differently. A fix
  would show the warnings in the form.
- **A save can replace a case that was deployed a moment before.** The test panel picks a file name
  that neither the draft nor the files it has just read hold
  (`packages/web/src/task/test-panel/save/save.ts`). When a pull adds a case under that name between
  this read and the write, the page still remembers the old commit and the write carries the draft's
  version only, which a pull leaves as it is, so the draft then changes the new case to the saved one.
  Publishing a draft that held nothing else makes that final, and the review shows it as a change; one
  that held other files is refused as stale until it is rebased. A publish from elsewhere moves the
  draft's version on, and the save is refused. A fix would have the write name the deployed commit it
  expects.
- **A test can appear in a test panel that was cleared after it was started.** A new test, a panel
  opened from a run and **Open in test panel** on the Test tab clear the listed tests, but a test
  whose start the server has not answered yet is listed once it does
  (`packages/web/src/task/test-panel/store.ts`), beside an input it did not run with. It bites when
  the server is slow to answer. A fix would drop an answer for a list cleared since.
- **A case made of a run with a hidden value expects `null` in its place.** A capture that hides part
  of a value records `null` there and the path in `redactedPaths`, which `recordedCase`
  (`packages/catalog/src/case/recording.ts`) does not read, for the console and for
  `quasit run --save-case` alike. The replay is then given the `null` or fails on it. The server
  captures everything (`packages/server/src/engine/settled.ts`), so it bites only once capture can be
  narrowed. A fix would refuse to make a case of a run with a hidden value.
- **The draft's cases are not listed while Published's files cannot be read.** The Test tab then
  shows the failure alone, though the draft may hold cases. The server refuses that read while any
  deployed task does not load, so a draft that repairs such a task cannot be tested with its cases
  in the console before it is published. The list is made in
  `packages/web/src/task/cases/use-cases.ts`. A fix would list the draft's cases under the failure,
  as the Code tab does its files.
- **The review runs only the changed tasks' own cases.** The Cases panel of the draft's review lists
  the cases of each task with a changed file. A change that breaks a case of another task, one that
  calls the changed one, is not seen there and the review does not warn of it, though `quasit publish`
  on the command line replays every case. A fix would also list the cases of the tasks that reach a
  changed one.
- **Cases run over a commit the page does not show yet read as not run.** When another commit is
  deployed while a task's Test tab or the draft's review is open, a run of the cases is over that
  commit, so its results do not stand for the one shown: the toast counts what passed, as "passed
  against Published.", while every row says that it was not run, and the review warns of no failure.
  Once the page has read the new commit, as after a refused publish, the results appear. A draft that
  changes while several cases run does the same: each case runs on the draft as it then is, while the
  toast names one. A fix would read the deployed commit again after the cases have run, and run them
  all on the draft as it was at the start.
- **After a rebase the toast may not ask to run the cases again.** Pressed before the review has read
  the files, **Rebase on the latest commit** counts the changed tasks as having no cases. A fix would
  look for them once the rebase is done.
- **A limit above the server's default gets no note.** Under a limit above the one in the server's
  settings, a task's Limits panel says what the server allows. For a limit the settings leave out the
  server uses a default of its own (`packages/core/src/budget/limits.ts`) and does not tell it, so a
  timeout of `2h` shows no note and the server still applies its 30 minutes. It bites a server whose
  settings leave limits out, as they do at first. A fix would have the server answer the limits it
  uses.
- **A field in error may already have changed the draft.** The Limits panel writes at every keystroke
  that reads (`packages/web/src/task/limits/edit.ts`). With `30s` cleared and `45` typed, the field
  shows `45` with an error while the draft has no `timeoutMs`; `1m30s` typed over the old time shows
  an error while the draft holds 60000, and `1.5` in a count while it holds 1. The Contract panel does
  the same with every text that is a YAML mapping (`packages/web/src/task/contract/edit.ts`): with
  `type: object` typed and then `x: [` under it, the box shows both lines with an error while the
  draft holds `x:` without a value under the first, since that was a mapping before the `[`. A box in
  error also keeps its text when that schema is changed
  elsewhere, and its next keystroke that parses writes over that change. It bites whoever leaves the
  field like that: the draft's review shows what the draft holds, and so does the field, without the
  error, when the tab is shown again. A fix would write when the field is left, which is not what the
  console's design does: it too writes at every keystroke, a text in error included.
- **Clearing a limit can take more than its line, or be refused.** With the limit go a comment that
  stands alone between its key and its number, the anchor of its key (`&key timeoutMs: 5`), which the
  panel accepts though it refuses an anchored number, and the file's byte-order mark when `limits` is
  the first key and the limit its only one. Where a comment stands on a line of its own above or
  below the only limit, under a description written as a block just above, clearing would make the
  comment part of the description:
  it is refused, in words that say the file has no limits that can be changed here, though changing
  the number works. It bites files written by hand in these ways. A fix, in
  `packages/web/src/manifest/limits.ts`, would keep those parts, and word that refusal for what it is.
- **A comment under a schema in flow style can be lost.** In `input: { type: object }` with an indented
  comment on the next line, the comment is no part of the schema. Once a change moves the schema below
  its key, the comment reads as the schema's last line, though the box does not show it yet. The next
  keystroke in the box still starts from the file as it was; one made after an edit of another box or
  panel does not, and takes the comment out. The move also cuts the spaces at the end of a comment on
  the key's own line: `input: {} # hello   ` becomes `input: # hello`. It bites a file with such
  comments, edited so. A fix would keep the comment below apart when the schema moves, in
  `packages/web/src/manifest/contract.ts`, and the spaces in `places.ts` beside it.
- **Some YAML cannot stand in the Contract panel's boxes.** A schema that ends in a text written as
  `|+`, with blank lines after it, is refused when typed, and the panel shows no boxes when the file
  has it. An anchor typed over a schema whose key has one is refused too. The error says that the text
  cannot stand in the file, not which part of it. It bites whoever writes such YAML, which the Code
  tab takes. A fix would give those blank lines to the schema in
  `packages/web/src/manifest/places.ts`.
- **A schema put back after its key left the draft goes at the file's end.** With `input` deleted in
  the Code tab and Published's schema typed into the empty box, the file has the same content in
  another order, so it stays in the draft. It bites whoever does that; reverting the task gives the
  file back. A fix would put the key where Published has it.
- **A missing schema cannot be added to every `task.yaml`.** Where the file ends in the marker `...`,
  or its top-level keys are all indented, a schema typed into the empty box is refused, since its key
  would go on a line of its own at the file's end. The error, "This cannot stand in task.yaml as it is
  written.", blames the text typed, which is sound. It bites files written so; the Code tab takes the
  change. A fix, in `packages/web/src/manifest/contract.ts`, would put the key after the last one, as
  deep as that.
- **A file typed back to Published's text can stay in the draft.** While Published's files cannot be
  read, as while any published task is broken, the console has no text of Published's to compare with,
  so a `task.yaml` edited then in the Limits or Contract panel
  (`packages/web/src/task/manifest/file.tsx`), as any file in the Code tab, stays in the draft though
  it is as published again. It bites until the file is changed and changed back once they are read
  again; reverting the task takes it out. A fix would compare the draft's files with Published's once
  those are read.
- **A limit's note about the server can be out of date.** The Limits panel compares with the
  server's settings as the console last read them (`packages/web/src/task/page.tsx`), and keeps those
  when a later read fails. With the server's limit changed elsewhere and the read after it failed, the
  note names the old limit, or stays away under a new, lower one. It bites until the settings are read
  again. A fix would show no note while the last read of the settings failed.
- **A panel's field that is disabled while it has the focus keeps its state.** The Limits panel keeps
  its fields, and the Contract panel its box for the whole file, until a blur leaves them
  (`packages/web/src/task/limits/panel.tsx`, `packages/web/src/task/contract/panel.tsx`), and a field
  that is disabled while focused gets none. When the server stops keeping a draft while someone types
  there, a file that parses stays shown as one disabled box, and a cleared limit's field stays, until
  the tab is shown again. Nothing is written or lost. A fix would drop that state once the file's
  draft is off.
- **A tab before `#` at the end of a schema keeps it out of the Contract panel.** A schema whose last
  line belongs to a text written with `|` and reads as a tab and a `#`, as `\t# value` does, is taken
  for a comment after the schema (`packages/web/src/manifest/places.ts`), so the panel shows no boxes
  and says to edit the file in the Code tab. A comment after a schema that begins with a tab is left
  out of the box and stays when the schema is cut. A fix would tell a comment from a text's line by the
  parsed document.
- **The box for a whole `task.yaml` evens out line breaks.** The Contract panel's box for a file that
  does not parse writes every line break as the file's first one
  (`packages/web/src/task/contract/panel.tsx`), so a file that mixes them has more lines changed than
  were typed in. It bites whoever repairs such a file there. A fix would keep the breaks of the lines
  that were not typed in.
- **A server without `--overlays` does not say that a schema breaks a rule.** It goes on listing
  Published's tasks while the draft holds `type: strin`, so nothing stands under the Contract panel's
  boxes and the page keeps every tab. It bites a server with drafts started so. A fix would have the
  server check a draft it does not run.
- **The line named for one indented too far differs from the server's.** For a `properties:` one space
  deeper than the `type: object` above it, the Contract panel names its line, and the page's header
  and the Code tab, which show the server's message, name the line above, where the YAML library sees
  the fault begin. It bites whoever compares the two. A fix would choose the line in
  `packages/catalog/src/manifest/yaml.ts` as `packages/web/src/manifest/document.ts` does.
- **The forms change a `task.yaml` that the server refuses for a number that is not finite.** With
  `tools: .inf` in the file, the Limits panel, the Contract panel and the description's field read and
  change it, while the server's reader refuses it (`packages/catalog/src/manifest/yaml.ts`). Where the
  server lists the draft's tasks, the task no longer loads once they have been read again: the
  description has no field then, and the two panels go on changing the file, with the server's reason
  under the Contract panel's boxes. A server with drafts and without `--overlays` goes on listing
  Published's tasks, so there all three stay and nothing says why the file is refused. It bites
  whoever types such a number in the Code tab. A fix would refuse it in
  `packages/web/src/manifest/document.ts`.
- **A task's page over a working tree reads every file twice.** It reads them for the task's
  cases and again for the Limits and Contract panels each time the Overview tab is shown, though
  there both are read-only. A commit's files are read once and shared; a working tree has no
  commit to keep them by. It bites a large workspace served without `--ref`. A fix would hand
  the panels what `packages/web/src/task/cases/use-cases.ts` has read. There, too, the first
  showing of the Code tab after the Overview tab asks for the check twice for a task whose code
  is not read for calls, such as a prompt task (`packages/web/src/task/reads.ts`).
- **A grant the code calls can be removed while another task does not load.** The check stops at the
  first directory that does not load and then names no calls, so on every other TypeScript task's
  Overview tab nothing reads "Granted, never called" and every control can be used
  (`packages/web/src/task/may-call/calls.ts`). A publish of a draft so changed is refused, and the
  Code tab names the error once the other task loads. It bites until that is repaired. A fix would
  have the server check the tasks that do load.
- **The task's own box starts with a dash while the task does not load.** It has no kind then, so with
  a file in the draft it reads "—, changed in draft" (`packages/web/src/task/overview.tsx`). A fix
  would leave the dash out.
- **The controls that remove grants are out of view in a narrow window.** The overview's columns have
  fixed least widths, so at 1,024 pixels the last one is cut off at its right edge, where the controls
  are, until the page is scrolled sideways. A fix would let the columns shrink or stack.
- **A workflow whose task does not exist says that the task is granted no tools.** The page says "Does
  not exist" in the task's box and "Nothing: it is granted no tools." beside it
  (`packages/web/src/workflow/overview.tsx`), though nobody knows what it would call. A fix would say
  nothing there.
- **A grant can be removed after one failed check though the code calls it.** A check that fails as
  a request leaves the controls usable, and they stay so while the next check, of a later text, is
  being read (`packages/web/src/task/may-call/calls.ts`), so a call typed since is not seen in that
  time. A publish checks again and is refused. A fix would have the checker say which text its
  failure is for.
- **A grant the check cannot trace reads "Granted, never called".** For code that calls a tool
  by a computed name the server lists as never called each grant the code does not also call by
  its name, and for a task whose own schemas cannot be turned into types it lists no calls at
  all, so a grant the code calls can be removed (`packages/web/src/task/may-call/calls.ts`). The
  check names the fault in the Code tab, and a publish is refused. A fix would say nothing of
  the calls of a task with such a fault.
- **A form's write replaces what another window stored in the same file.** A write that meets a
  newer draft reads it and writes its own whole text of the file over it
  (`packages/web/src/draft/request.ts`), as typing in the Code tab does, so a description saved in
  one window is lost to a grant removed in another that had not read it. Other files of the draft
  are kept. A fix would refuse the write when the file changed since the window read it.
- **Some forms of `tools` are refused or lose a mark when a grant is removed.** An entry with a
  comment between its keys that is indented no deeper than its dash, and the last grant under a
  key written `? tools` (every grant there when the first dash is on the line of its `:`), are
  refused and removed in the text. A comment under an entry that is indented with a tab after
  its spaces stays, as do the empty lines that end a `|+` scalar; a byte order mark goes when
  `tools` is the file's first key and loses its last grant
  (`packages/web/src/manifest/grants.ts`). No other value of the file changes. A fix would take
  the entry's extent from the parser's tokens.
- **The two pickers of grants are cut off in a narrow window.** They are as wide as the overview's
  columns, which have fixed least widths, so at 1,024 pixels the filter and the Cancel button are
  partly out of view until the page is scrolled sideways. A fix would let the columns shrink or stack.
- **A note about a grant never called can be out of date.** The Problems strip keeps the notes of
  the last check while a newer one is read, as it keeps other problems, so right after a call is
  typed the note still says the code never calls the grant
  (`packages/web/src/task/code/problems.ts`). Right after a grant is removed, the note of the last
  check stays and names it by its alias, since the file no longer gives the alias a target. A fix
  would hold the notes back until the check of the text shown has answered.
- **On a server run from a working tree, "May call" can show the grants of an older `task.yaml`.**
  Such a server has no commit, so the file is read once for as long as the Overview tab stays mounted
  (`packages/web/src/task/manifest/file.tsx`), and the column shows what that text binds
  (`packages/web/src/task/page.tsx`). After **New workflow** and back, with the file changed on disk
  meanwhile, the list of tasks is read again and the file is not, so the column shows the old grants
  until the tab is left and shown again. Nothing can be written there, since a working tree keeps no
  draft. A fix would read the file again when the page is shown again.
- **"Grant to a task" can say "once you publish" of a file that is as published again.** Granting
  again what the draft had removed can give Published's text, and the toast says that the grants are as
  published again only when every file written is, and only when Published's files could be read
  (`packages/web/src/task/grant-to-task/task-picker.tsx`). Of several tasks picked of which some are
  as published again, and of any after a failed read, it says "They may call it once you publish."
  After a failed read such a file also stays in the draft, equal to Published's. A fix would name the
  tasks that are as published again apart from the others.
- **Granting into an empty `tools` list that is not on the key's line moves a comment.** With
  `tools:`, blank lines, and `[]` on a line of its own, the blank lines go and a comment beside the
  `[]` moves up to the `tools:` line, behind one that is there
  (`packages/web/src/manifest/new-grants.ts`). No value changes. A fix would replace the `[]` where
  it stands.
- **Some files that could take a grant send it to the Code tab.** `tools: ~` and `tools: null`, a
  list whose last entry ends in a block scalar that keeps its final blank lines (`|+`, `>+`), a
  scalar that begins with a tab, and a file that is empty, only comments, or ends in `...` are
  refused, with "Grant in draft" off (`packages/web/src/manifest/new-grants.ts`). A fix would open
  each of those forms.
- **"Grant to a task" does not offer to read the files again.** When the read of Published's files
  fails, the title of the button that is off says why, but they are read again only once no card is
  picked and one is picked anew (`packages/web/src/task/grant-to-task/task-picker.tsx`). A fix would
  say why in the picker, with **Try again**.
- **A new workflow of a task in a set with a very long part starts in a folder the server refuses.**
  It is filed in the first eight parts of the task's set
  (`packages/web/src/workflow/config/drafts.ts`), and a part of a folder has at most 100 characters,
  which a part of a task's name may exceed. The save is then refused until another folder is chosen.
  A fix would leave such a workflow unsorted.
- **A save that is applied after a restore ends in a conflict with itself, and no event lets the user
  leave a conflict.** In `packages/web/src/draft/edits/reduce.ts` a save whose answer comes from
  another restore epoch is not settled. The handshake then reads a draft that holds the same values,
  and the state is a conflict between two equal values. The reducer has no event for "keep mine" or
  "take the current one", so a conflict ends only if the server's draft changes again. No screen uses
  the reducer yet. A fix would add those two events with the screen that shows a conflict, and take
  equal values as no conflict.
- **The reducer of a draft's edits leaves the repeat of an unanswered save to its caller.**
  `canSubmit` in `packages/web/src/draft/edits/state.ts` covers new saves only. A save without an answer stays in `sent`, to be repeated under the same request ID, and so does one that was accepted while a handshake was needed. Nothing says that it must not be repeated during the handshake: the
  caller has to look at `handshake` itself. No screen uses the reducer yet. A fix would give the
  caller one answer for "may repeat".
- **Autosave stays off for a text that the server refused because of the restore epoch.** In
  `packages/web/src/draft/edits/reduce.ts` a refusal sets `refused` to the generation that was sent,
  whatever its cause, and `canAutosave` in `state.ts` beside it is false for that generation. After
  the handshake the text is still unsaved until the user saves by hand or types again. No screen uses
  the reducer yet. A fix would clear `refused` when a handshake is adopted.
- **A late answer from the epoch that a restore left costs one more handshake.** In
  `packages/web/src/draft/edits/reduce.ts` a handshake counts only if no other history was seen since
  it began, and an answer that nobody waits for is a read of the draft it carries. A read of the old
  epoch that arrives late is such a history, and so is the late answer to an old save or to an earlier
  handshake, so the handshake is asked for again though nothing changed. It delays sending and loses
  nothing. A fix would ignore a history that was already left.
- **Two tasks of one name give two identical options in the field that links to a task.**
  `packages/web/src/task/fields/link-field.tsx` labels each option with the task's name. The selection
  is by ID and stays right, but the user cannot tell the options apart. An empty list of targets, as
  while they load, also reads as "no longer exists" for the selected task. No screen uses the field
  yet. A fix would add the directory of a task to its label and take a state for "not loaded".
- **The token table of a call gives part sums as if a count that was not reported were zero.**
  `tokenRows` in `packages/web/src/run/call-code.ts` adds the tokens read from and written to the
  cache, and takes the reasoning from the output, with zero for a count that the report left out. A
  report of only `cacheRead: 7` and `output: 9` reads "Cached input 7" and "Answer 9" though the cache
  writes and the reasoning are unknown, and one of `output: 2` with `reasoning: 9` reads "Answer -7".
  The heading says "Tokens (incomplete)" then, and the total is the reported one. The run screen and
  the view of a recorded run (`packages/web/src/run/evidence/tree.tsx`) both show it. A fix would show
  a dash for a sum with a part missing.
- **The view of a recorded run shows a recorded `-0` as `0`.** `InvocationView` in
  `packages/web/src/run/evidence/tree.tsx` takes the input and output of a call as parsed values and
  prints them through `JsonBlock`, which writes both zeros alike, as the other screens do. Under
  "Conflicting answers" in `packages/web/src/run/evidence/coverage.tsx` the answers `{ "f": -0 }` and
  `{ "f": 0 }` look the same for that reason. The exact input of a call in that panel is the recorded
  text and keeps the sign. No screen uses these views yet. A fix would take the recorded text there
  too.
- **A publication receipt that is newer than the heads shown with it reads falsely.** `completedLines`
  in `packages/web/src/review/saved/receipt.tsx` compares the receipt with the heads it is given: with
  a receipt that made Live a44 and heads still at a40 the page reads "published d41 as Live a44" and
  then "Live is now a40". If such a receipt is of another review, `standing.ts` beside it still offers
  Publish for this one, since it looks only at the heads. The server's answer with a receipt carries
  its own heads, so this needs a screen that passes older ones; none uses the view yet. A fix would
  take the heads from the answer that brought the receipt.
- **An offer of a model request with an empty cost shows no cost.** `offerRows` in
  `packages/web/src/review/saved/model-consent.tsx` says "Unknown, which does not mean free" only for
  a cost that is absent, so an empty text is shown as a blank, which reads as free. An offer without
  one of its two allowances throws while it renders. No screen uses the view yet. A fix would treat an
  empty cost as an unknown one and give the allowances a default wording.
- **The headings of a recorded run do not name its calls.** In
  `packages/web/src/run/evidence/tree.tsx` and `coverage.tsx` the name of a call is a `span`, while
  "Input", "Output" and "Exact input" are headings of one level. Going by heading gives "Input,
  Output, Input, Output" without whose, and a nested call stands at the level of its caller. No screen
  uses these views yet. A fix would make the name of a call a heading whose level follows its depth.

## Build

- **Every build of the console warns about its size.** The script is about 1,370 kB, over the 1,024 kB
  set in `packages/web/vite.config.mjs`, so the warning says nothing new when the script grows. A fix
  would split the script or raise the limit.

## Command line

- **The command line trusts the shape of a JSON object that a server answers.** It reads an answer by
  the types generated from the API's document and checks only that the answer is a JSON object, and
  the pattern of a run ID and of a commit's name. Against a program that answers `POST /runs` with
  an object without `runId`, `quasit run` says that it started the run `undefined` and reads
  `/runs/undefined`, since the pattern is tried on the text `undefined`; against one that answers
  `GET /runs/<id>` with an object without `run`, it says "The run failed" after one read instead of
  trying again. This server gives neither answer. A fix would check those two members in
  `packages/client/src/runs/answer.ts`.

## Tests

- **Two tests of the pass that decides cancellations cannot see what they are about.** In
  `packages/server/test/durable/cancellation/pending.test.ts`, "a stop waits for nothing, leaves
  what was not decided pending and nothing under way" counts open transactions only after the lock
  was let go, so it cannot tell a backend that still waited for the lock at the stop from one that
  was cancelled. `losingCommits` in `packages/server/test/support/durable/commits.ts` loses a commit
  or its answer at once, so no test ends a decision at its limit or at a stop while a commit is
  under way. Both were tried by hand against a real database and the code was right. A fix would
  count the waiting backends before the unlock, and hold a commit in the fixture. Two more: "all
  pending requests are decided, oldest first, over as many pages as there are" passes when a page
  has no limit at all, and the case in `reconcile.test.ts` that gives a waiting decision up aborts
  before that decision has come to the gate, so it does not show that an abort ends the wait for a
  gate. The code bounds each page and ends that wait.
- **The tests of the guard before a durable call leave lines of it unheld.** With the call that
  calls `onStop` off removed from `packages/server/src/durable/discovery/sending/once.ts`, all 32
  tests of `packages/server/test/durable/discovery/sending/once.test.ts` pass: the code is right, and
  without that line each replaced connection would leave two listeners and a timer until the run
  ends. And "a call that still holds all it needs passes, changes nothing and leaves no transaction
  open" in `recheck.test.ts` counted one open transaction once on a loaded machine and passed alone;
  the cause is not known. In `handoff.ts` beside it, all tests pass with the policy asked last in
  `refuseInitiation`, where a policy that closes the runs or uses the time up would still let the
  request begin, and with `checked = undefined` removed from `recheck`, where `start` would take an
  earlier check while a second one is pending. The code is right in both. And a fault that lets a
  call start again after its request began makes the tests spin without an end and never fail, since
  the loop leaves no turn for the timeout of the test. A fix would count the listeners after a call,
  find what the count of transactions saw, add a policy that closes the runs and a `start` during a
  second check, and bound how often a call starts again in the tests.
- **Three tests of the checks that a durable run waits for prove less than they say.** In
  `packages/server/test/durable/patient-read.test.ts`: "a close ends the wait of a run for its …"
  passes when the pause ignores the close, since its shortened pause ends by itself within the
  grace; "a run that is … while it waits for its … ends as that" passes when the library's error
  that stops a run is tried again once; and a failed assertion between a close and the next launch
  leaves the shared worker closed, which fails the files that follow. That a close ends a pause is
  shown for the same pause in `journal/saved-steps.test.ts`. A fix would hold a long pause open
  across the close, count the queries after the library's error, and launch again in a `finally`.
- **One failed test of a durable close fails the tests after it.** The durable tests of one process share
  its one library. Those that close it and launch it again, such as in
  `packages/server/test/durable/prompt-close.test.ts` and
  `packages/server/test/durable/host/shutdown.test.ts`, do not launch it when an assertion fails in
  between. The later tests then fail with "The durable runs are closed", so only the first failure says
  what is wrong. A fix would launch again as each such test finishes.
- **That an attempt at a durable run waits a turn before it counts its steps has no test.** With a
  microtask in place of the turn in `allStored` (`packages/server/src/durable/workflow.ts`) the tests of
  a close pass, and no input is known that shows the difference. A fix would hold a step that gets its
  body late in the turn in which its attempt ends, and see the close wait for it.
- **A test of a durable run's discovery gives the check of the owner a signal that never closes.**
  `discovering` in `packages/server/test/durable/discovery/list.test.ts` hands that check the open
  signal whatever signal the discovery gets, where the server hands it the closing one. So "a run
  that another execution took is left to it, also when the lists are closed meanwhile" does not show
  what the check does when the close and the library's error come together. A fix would give the
  fixture the signal of the test.
- **Some rare paths of the console's sender have no test.** In `packages/web/src/api/client.ts`: a
  body that is neither JSON nor empty, a `TypeError` thrown while an answer's JSON is read, a body
  that fails to arrive on a refused answer or for a reason other than the deadline, and how long the
  deadline of a `POST` without a body is. A change to one of those passes the suite.
- **What the Limits and Contract panels decide to show has no test.** Which hint a limit's field
  has, when the Contract panel's chip is hidden, which fields and which box stay while they have the
  focus, and that a failed read of Published's files stands over the draft's file are decided in the
  views (`packages/web/src/task/limits/panel.tsx`, `contract/panel.tsx`, `manifest/file.tsx`,
  `manifest/focus.ts`), which no test renders. A change to one of them passes the suite, as does one
  that loses Published's text of a file the draft holds, in `manifest/read.ts`. A fix would move those
  decisions into functions without a view and test them.
- **What a description's field and the Problems strip decide has no test.** No test renders a view.
  So these changes pass the suite: typing that does not mark the text as not saved, a refused save
  that does not mark it again, the text sent with the blanks around it
  (`packages/web/src/task/description/line.tsx`), and a strip that says "Reading the check…"
  whenever it has no heading (`packages/web/src/task/code/problems-strip.tsx`), which is the fault
  that strip had. A fix would move those decisions into functions without a view and test them.
- **Some request details of the console have no test.** The cursor of a task's history pages
  (`packages/web/src/task/history/use-pages.ts`), the commit of a commit's files
  (`packages/web/src/task/history/commit-files.ts`), the limit of a workflow's live runs
  (`packages/web/src/workflows/use-live.ts`) and the overlay sent with a check
  (`packages/web/src/draft/check.ts`). The tests of those screens replace the request.
- **Some paths of a task's grants in the console have no test.** Which list a task keeps its grants
  from when the draft deletes its `task.yaml` or the text cannot be read, Published's or the working
  one, in `packages/web/src/task/drafted-grants.ts`; a `with` that is empty or a text in
  `packages/web/src/manifest/new-grants.ts`; the toast of "Grant a tool" for two names
  that end alike (`packages/web/src/task/grant-tool/grant.ts`); a namespace made of a name with
  characters outside the first 65,536 (`packages/web/src/task/grant-tool/namespace.ts`); and a copy
  and a task of one name as two pages of a new workflow (`packages/web/src/workflow/config/drafts.ts`).
  A change to one of those passes the suite.
- **No test renders the console.** The suite has no DOM, so what a component shows, its effects, where
  the focus goes and how the hooks are wired to the stores are not covered; the tests call the
  functions beneath. A fix would add a DOM environment for `packages/web/test`.
- **Some tests show that nothing happens by waiting 500 ms.** On a slow machine the thing could come
  later and the test would still pass: `queue.test.ts`, `local-change.test.ts` and two files of
  `start-up/` in `packages/server/test/durable/`. A fix would wait for an event that comes after it.
- **Some of how a durable run's time is read has no test.** The read asks the library for the run by
  its ID, its workflow's name and the application, without its input and result
  (`packages/server/src/durable/journal/workflow-time.ts`). A change that drops the name or the
  application, or that loads the input and the result too, passes the suite, as does one that takes
  the stored deadline for the one the attempt was given, which the read compares. A fix would look at
  what the read asks for, and read after an operator's resume from the attempt that it overtook. The
  clock made of that time (`packages/server/src/durable/host/clock.ts`) has no test with a claim, a
  cap or a system clock of zero.
- **That a saved answer is charged whatever the clocks say has no test.** The charge that a repeated
  evaluation takes for a saved answer (`packages/core/src/journal/task-calls.ts`) passes over the
  deadlines, since a saved answer takes no time. One made to look at the caller's deadline first
  passes the suite, though a deadline that had just passed would then stop the run without that
  charge. So does a check that refuses a charge saved for a call that was refused before it could
  run, which is accepted and taken from no account. A fix would repeat a run with a clock that is
  past the deadline as a saved answer is charged, and one with such a charge.
- **Some details of a hosted durable run have no test.** No test fails when a stored task's text is
  parsed before the digests of the other texts are compared
  (`packages/server/src/durable/admission/catalog.ts`). In
  `packages/server/src/durable/host/prepare.ts` the discovery can be given a policy that grants
  everything, or core's own depth in place of the envelope's, with every test green; a call is still
  refused, since the policy is asked again before each. And a journal that goes on recording after the
  library said the run was lost passes too (`packages/server/src/durable/journal/open.ts`); the library
  checks the owner again at each write. The code does all of these rightly. A fix would count the texts
  parsed when a later row has a wrong digest, compare a hosted run's recorded grants and depth with its
  envelope, and count the records of a journal after such an error.
- **Some details of the mark of an interrupted durable run have no test.** These changes pass the
  suite: in `packages/server/src/durable/interruption/mark.ts`, a time stored with a fraction of a
  millisecond, another text in the line that is logged while the mark waits for the database, and a
  query sent for a caller that is not the run before it is refused; and in
  `packages/server/src/store/schema.ts`, a table that refuses the largest position its column can
  hold. The code does all of these rightly. A fix would compare the stored time with its whole part,
  collect the logged lines, count the queries of a refused caller, and store a mark at that position.
- **A stale or missing generated file has no test.** `packages/api/test/generate.test.ts` covers a file
  that was edited, but not one that is missing, nor one left in `packages/api/src/generated/` that the
  document no longer produces. The check in `packages/api/scripts/generate.mjs` looks for both.
- **The health tests can meet another program's port.** On macOS a server on every interface can be
  given a port that another program holds on `127.0.0.1`, and the test then reaches that program. The
  test of a refused connection also counts on its port staying free. See
  `packages/server/test/server/health-check.test.ts`.
- **The client's default time limits have no test.** Those of a check, of reading and applying settings
  and of listing contracts (`packages/client/src/`). The tests of a check and of listing pass a shorter
  limit of their own, so a change to a default passes the suite.
- **Some paths of a TypeScript task at a given instant have no test.** With `Invocation.startedAt`
  set, `packages/driver-typescript/test/sandbox/fixed-instant.test.ts` shows the CPU limit and the
  deadline. Nothing shows the memory limit or the call caps there, the instant of a child task that
  was given one, or the clock after a rejected call and inside a promise callback. A change that
  reads the host's clock and drops the answer also passes. A fix would run the cases of
  `limits.test.ts` once more with an instant, and add a child and a rejected call to the second test.
- **Two details of a recorded model response have no test.** That an optional member that is `null`
  counts as absent is shown for `namespace` and `responseId` only, so a `null` count or `durationMs`
  could be refused again unseen. And `packages/driver-inference/test/provider/response.test.ts`
  takes what it expects from its own input, so a member dropped from both the fixture and the
  projection passes. A fix would add a `null` to each optional member of the fixture and write the
  expected record out.
- **Two tests of a run's journal pass only after another test of their file.** In
  `packages/server/test/durable/journal/open.test.ts`, the test of a step's time and the test of a
  record that cannot be sealed do not ask for the fixture that launches the durable runs, so either
  fails before its assertions when it is run alone. A fix would have both ask for it.
- **Three details of the transaction that queues a durable run have no test.** In
  `packages/server/test/durable/admission/transaction.test.ts`, nothing shows a callback that catches
  the refusal of a run it queued and then returns: the transaction is rolled back and the refusal
  thrown all the same. The two tests that a session is given back do not say whether the transaction
  was committed or rolled back. And a refusal is compared by its members and not as the same error, so
  an equal copy would pass. A fix would add the first case, assert the outcome in the two tests, and
  compare with `toBe`.
- **The tests of the classification of durable runs leave rows of its table open.** Each of these
  changes to `packages/server/src/durable/history/summary/` passes every test under
  `packages/server/test/durable/history/summary/`: a blocked or stopping run counted as failed in the
  slices (`served.ts`); the other filters ignored when a status is asked for (`page.ts`); an origin that
  is not known, or a task that is not text, kept on the run (`run.ts`). The code is right in each. A fix
  would add those rows to the tables of the test files.
- **The tests of the check of saved selections leave four lines of it unheld.** Each of these passes
  every test under `packages/server/test/saved/check/`: the comparison of two expected interfaces also
  made where the tool was seen (`content/expected.ts`); `grant.subject` in place of `subjectOf` in
  `storedCalls`, so that a plain object causes a read (`read/selection.ts`); a product read before the
  authorization, since the test knows only some ways to write that query (`stored.test.ts`); and the
  turns that the reader gives the server taken out. In `content/cases.ts` a mock without a known
  interface counts as an answer, which changes no verdict, since its binding is `incompatible`. The
  code is right in the others. A fix would add a test for each, and count the bytes that are read.
- **The tests of lease acquisitions leave three things open.** With `FOR UPDATE` made `FOR SHARE`
  where a check or a release locks its rows (`packages/server/src/store/leases/acquisition.ts`), every
  test in `packages/server/test/store/leases/acquisition.test.ts` passes, although two releases of one
  key at once could then deadlock. On a database whose collation is `C`, the test of the lock order
  passes without `COLLATE "C"`, since the two orders are then the same. And that test fails through a
  refused lock of the database, not through its assertion, and leaves a rejection unhandled when it
  does. The code is right in each. A fix would add two releases at once, create the test database with
  another collation, and await the waiting statement.
- **A test of runs that wait for their owner can fail on a single core.** "runs that call a tool until
  their time is over all end as that, on a healthy database" in
  `packages/server/test/durable/host/unanswered-owner.test.ts` failed so when it was pinned to one. A
  fix would count turns in place of time.
- **A connection that the database ends once failed a run in which every test passed.** Vitest caught an
  uncaught "terminating connection due to administrator command" on 2027-01-01 while
  `packages/server/test/durable/discovery/sending/recheck.test.ts` ran, and failed the whole run on CI.
  A test database is dropped `WITH (FORCE)`, which ends whatever is still connected. Every pool of that
  file listens for errors, so the source is not known. A fix would find the client that nothing listens
  to.
- **The tests of the store of model spend leave three things open.** Every case in
  `packages/server/test/store/spend/store.test.ts` passes without any one of the checks of a
  reservation's input (`validText` on the grant, on the ID and on the path, `validCount` on the attempt,
  `validAmounts`, the check of `boundTokens`), and with `reserved_at` stored in seconds, where only the
  sum by hour reads it, whose test writes its records itself. And when `untilBlocked` of `sessions.ts`
  gives up, the cleanup rolls the waiting session back before the one that holds the lock, so the test
  ends only after the ten seconds of the hook. The code is right in each. A fix would add a row for each
  refused input, read the column, and release the blocking session first.
- **The tests of workflow occupancy leave four things open.** All 20 tests under
  `packages/server/test/store/occupancy` pass with `quasit_workflow_occupancy_open` made an ordinary
  index in place of a unique one (`packages/server/src/store/occupancy/schema.ts`), with a repeated
  hand-off known by any recorded poll (`handed_off_by IS NOT NULL` in `readSegment`), with an open
  segment that blocks now only from its start (`start_at <= $3` added in `findBlocker`), and with
  `latestSegment` ordered by `start_at` alone. The code is right in each. A fix would insert a second
  open segment of one execution directly, hand off to one run from a second poll, ask for a blocker
  with a `now` before the start of an open segment, and ask for the latest segment after one that
  starts and ends at one instant.
- **No test holds that a read of a sealed argument frees one place only.** With `underWay -= 1` made
  `underWay = 0` (`packages/server/src/durable/history/bounded-reads.ts`), all cases of
  `packages/server/test/durable/history/input.test.ts` pass, although a query that is still under way
  then loses its place. The code is right. A fix would hold the query that took the freed place and
  expect one read more to be refused.
- **No test holds that two stamps of one identity count once in a review's basis.**
  `reviewEligibility` (`packages/server/src/saved/review/basis.ts`) finds a protected identity without
  a stamp by counting distinct identities. Counting the stamps instead passes every test, and then a
  second stamp of one identity hides the missing stamp of another, so the review stays eligible. A fix
  would add a case with a repeated stamp in place of the missing one.
- **No test of the body reader can show a name that `JSON.parse` reads wrongly.** The tests of
  `packages/server/test/saved/input/content.test.ts` take the value they expect from `JSON.parse` of
  the same text, so the reader is compared with what it is built on. A fix would write the expected
  values out.
- **Two tests of calls made side by side need the tasks to start in turn.** In
  `packages/server/test/durable/changes/calls.test.ts` the root starts three tasks at once, and the
  tests expect their writes to be issued in the order in which the tasks were started. Each task has a
  sandbox of its own, and the sandboxes can begin in any order. On a host with a load of about 175 the
  first task began last, so another write met the limit and the values differed, and both tests failed.
  Each call was made in the order in which it was issued, as it should be. A fix would let the tasks
  begin one after another, or hold the values to the order that was recorded.
- **Some rules of the due time of a schedule have no test.** In
  `packages/server/test/triggers/occurrences.test.ts` no case gives `isCurrentTimer` an enabled
  generation lower than the fired one, so a comparison with `<=` passes every test. No case calls
  `dueOccurrence` around a local hour that a clock change skips. Nor does a test fail if `decideSlot` in
  `packages/server/src/store/schedules/decide.ts` reads the time before it has its locks, so that a slot
  which waits for them past its 30 seconds would still be decided. The code is right in all three today.
  A fix would add the cases.
- **No test inserts a row against the constraints on the notices of failures.** They are in
  `packages/server/src/store/notices/schema.ts` and `events.ts` and refuse a decision or a failure
  without the members of its kind. They were tried by hand. The code writes nothing that they refuse. A
  fix would be a table of refused rows.
- **No test inserts a row against the constraints on the decisions of schedules.** That covers the
  foreign keys, the checks and the two unique keys in `packages/server/src/store/schedules/schema.ts`.
  The code keeps to them by its locks. A fix would insert a row against each one.
- **No test covers the check of the principal of an arriving command.** With `requirePrincipal` removed
  from `bindingOf` or `lookUpCommand` in `packages/server/src/store/saved/receipts/store.ts`, every test
  in `packages/server/test/store/saved/receipts` passes. The check matters: a lone surrogate becomes
  U+FFFD in bytes, so without it the principal `"\ud800"` would share the window and the receipts of the
  principal `"�"`. The code is right today. A fix would add two rows for a principal to the cases that
  are "not made for" an ill-formed operation.
- **No test shows that a subject recovers while another of its kind still fails.** The test "ends the
  episode of the subject that recovers, and of no other of its kind" in
  `packages/server/test/store/notices/events.test.ts` checks that the other subject is still failing,
  and not that the first one recovered. A change that ends no episode while two subjects of one kind
  fail passes every test. A fix would fail the first subject again and expect a new episode.
- **The examples of saved workspace requests lack several pairs.** In
  `packages/server/test/support/saved/examples.ts` no pair shows a save that missed a publication,
  though a comment states its rule, nor a conflict for a name that is taken, nor a diagnostic on a
  case or on the workspace. The tasks and the `createTask` edit in them carry no driver, which a
  saved version of a task requires. No test requires the restore epoch to be decimal
  text. A route that needs one of these has to define it first. A fix would add each pair with the
  route that answers it.
- **No test renders the three field components of a task.** The tests of
  `packages/web/src/task/fields/` cover `link.ts` and `text.ts`. `link-field.tsx`, `text-field.tsx`
  and `versions.tsx` are rendered by none, so a component that passed the wrong text to
  `fromTextArea`, or the problems of the wrong field to `aria-describedby`, would pass. A test that
  imports a `.tsx` file fails the root type check, which sets no `jsx` option. A fix would set it and
  render the components with `react-dom/server`.
- **Two guards of the reducer of a draft's edits are held by no test.** In
  `packages/web/src/draft/edits/reduce.ts` every test passes without the comparison of generations in
  `answersSent`, which matters only if a request ID repeats, and without the `structuredClone` of the
  values that are sent, which matters only if a caller changes values in place. The rules of the handshake are tested by fixed sequences alone, and a reducer that drops a `saved` nobody waits for during a handshake passes them. A fix would add a case for each guard and a test of
  random sequences against a model.
- **The ticket test of the HTTP driver does not check the body that is sent.**
  `packages/driver-http/test/task-call.test.ts` compares the method and the URL of what its server
  received. A driver that sent `{}` instead of the ticket passes every test of that file; "sends a
  POST with its JSON body" in `packages/driver-http/test/request/tool.test.ts` catches it for the tool
  alone. A fix would compare the received body with the body of the call, in a form that cannot hold
  the credential.
- **The ticket test of the HTTP driver looks for the secret only where a run is expected to keep it
  out.** `packages/driver-http/test/task-call.test.ts` searches the result and the records of a granted
  run for its made-up credential before it compares them. A fault that put the credential into the URL
  of a request, or into the error, the revision or the input that a refused run records, is not
  searched for: the first three fail an assertion that prints the value, and a refused run with the
  credential in its recorded input passes, since `toMatchObject` with `input: {}` accepts more keys.
  No such fault exists today. A fix would search the requests and the records before each comparison,
  and compare the refused input exactly.
- **The views of a saved review and of a recorded run pass ten faults.** Each of these builds and
  passes every test under `packages/web/test/review/saved/` and `packages/web/test/run/evidence/`: the
  verdict of the coverage worked out from the calls instead of taken from the server; Publish offered
  while the check is under way (`standing.ts`); a second button beside a pending receipt; Cancel of
  the model consent giving consent, since no test presses a button; a completed receipt of another
  review not blocking this one; the retries of a call not shown; "The run asked no model." not shown;
  an error reply in a turn called a reply; a missing total of a run shown as zero, since the
  expression in `tree.test.ts` reaches the total of a call; and spaces in a recorded input collapsed,
  since `test/support/markup.ts` collapses them too. The code is right in each. A fix would be the
  tests of the screen that first uses these views, with one case for each.
- **A commit that failed but is reported as done passes the test of a loss during the commit.** "is
  whole or absent for the next owner from its first read, when lost during the commit" in
  `packages/server/test/durable/admission/lock-loss.test.ts` compares what is stored with the outcome,
  but the COMMIT wins its race with the end of the session on nearly every run, so a decision that
  returns after a failed COMMIT still passes. The test of a COMMIT that is not answered catches that
  fault. A fix would end the session before the COMMIT is sent.
- **Two tests of the lock session do not fail by what they are named for.** In
  `packages/server/test/durable/admission/lock-queue.test.ts`, "keeps the session when the server
  cancels a statement that outlasts the limit and that nothing waits for" still passes when its
  statement ends well after half a second instead of being cancelled, since it does not look at how
  the statement ended. And "gives up a session on which a statement was not answered, with all that
  waited for it" fails only by the test's own time limit of thirty seconds when the session is not
  given up, since it waits for `lost` before it asserts. The code is right in both. A fix would assert
  the cancellation's code in the first and what the waiting statement got before `lost` in the second.
- **Four faults in the preparation of a save pass its tests.** Skipping the comparison of what a
  discard saw live (`liveVersion` in `packages/server/src/saved/save/preconditions.ts`), trimming the
  options of a task before they are hashed, trimming the text of a replacement, and leaving the
  options of a new task unmarked as written (`createTask` in
  `packages/server/src/saved/save/edits.ts`), so that no diagnostic is made for them, each leave
  `packages/server/test/saved/save` passing. The code does all four rightly. A fix would discard a
  task and a case whose live version has moved, would save options and a replacement that begin and
  end with white space, and would create a task with broken options.
- **Five faults in the commit of a save pass its tests.** A save that was prepared before a
  publication is refused by two comparisons, of Live and of the code sequence (`isCurrent` in
  `packages/server/src/saved/save/selection.ts`), and the one test for it changes both at once, so
  either may be removed. The comparison of a case's stored owner with its membership
  (`packages/server/src/store/saved/draft/members.ts`), the bound of 32 MiB after which a check covers
  every task (`packages/server/src/saved/save/coverage.ts`), and the copies that `saveDraft` makes of
  a receipt's bytes can each be removed as well, with `packages/server/test/durable/admission`,
  `test/saved/save` and `test/store/saved/draft` passing. The code does all five rightly. A fix would
  publish with Live or the code changed alone, store a case under another owner than its membership
  has, save over a draft of more than the bound, and change the bytes of a command while it waits.
- **Two properties of the pins of a selection have no test.** No test has a delete of the snapshot
  that rolls back while an acquisition waits for it, and every test passes with `FOR UPDATE` in place
  of `FOR KEY SHARE` in `acquirePin` (`packages/server/src/store/saved/validation/pins.ts`), which
  would make an acquisition wait for any update of the snapshot's row. The code is right in both. A
  fix would add the rollback and an update of another column beside an acquisition to
  `packages/server/test/store/saved/validation/pins.test.ts`.
- **Some tests fail by their time bound alone on a loaded machine.** Each of these passes alone and
  has failed in a whole run beside other work: the cases of the journal in core, whose helper gives a
  pending step one second (`packages/core/test/support/journal.ts`); the case that reserves before
  each retry in `packages/driver-inference/test/task/usage.test.ts`, with five seconds; three cases
  that run git in `packages/catalog/test` (`catalog/git.test.ts`, `git/repository.test.ts`,
  `workspace/mounts.test.ts`), with five seconds; and the case that cancels a held run in
  `packages/server/test/durable/start-up/failed-launches.test.ts`, with thirty. A failure of one of
  them says nothing of the code until the case fails alone. A fix would wait on an event where one
  exists and widen the bound where none does.
- **Two properties of the pool for sealed arguments have no test that fails for them.** In
  `packages/server/test/durable/history/read-pool.test.ts` the first case opens the pool with its
  defaults and reaches none of them, and every other case gives its own limits, so with 50 sessions
  and no limit of time as the defaults of `openSealedReads` all of them pass. The defaults are right:
  two blocked reads ended after five seconds each, and a third that waited for a session likewise. And
  the relay of the case that replaces a session looks for the server's error in one piece of what it
  passes on, so if that error arrives split over two pieces the relay goes on forwarding, and the case
  passes also when the pool does not destroy the socket. Fixes would read the limits from a pool
  opened without options, and keep the start of the error across pieces.
- **The test of what a durable run stores seals its steps without their position and name.**
  `packages/server/test/support/durable/carrying.ts` writes and reads its results by their kind and
  path alone, where the journal seals each record with the position and name of its step. So
  `packages/server/test/durable/stored-content.test.ts` shows that nothing of a run is stored in the
  clear, but not with the seal that a run uses. A fix would give the fixture's records their step, as
  the journal does.
- **Five properties of how a caller hears the end of a called task's time have no test that fails for
  them.** In `packages/core/src/journal/replay.ts`, a result whose caller's close is already taken
  waits for the close taken before that one: with that wait removed every case of
  `packages/core/test/journal` passes. A case there releases its tool before it looks at the records,
  and its outline sorts by position, so a nested close that does not wait for the writes still
  outstanding passes too. A third case starts from a journal that no run leaves, with the entry of a
  second child saved and the place of the first empty. In
  `packages/server/test/durable/host/child-end.test.ts` the disposal of the root is held along with
  the child's, so a close that no longer waits for a child that was left passes, and both cases need
  the child's driver opened within 500 ms of its entry. Fixes would hold the child's disposal alone,
  look at the records before the tool is released, and wait on the driver's opening.
- **No test kills a durable host whose task was ended by the timer of its deadline.** The kills in
  `packages/server/test/durable/interruption/time-kills.test.ts` let time pass by moving the host's
  monotonic clock (`skipTime` in `packages/server/test/support/durable/cutting.ts`), which calls no
  timer, so the sandbox or the next check notices the end. The timer itself is tested only in a
  process that lives on. Nor is a host killed inside the library's own write of a run's outcome: the
  latest kill comes after the close of the root is stored and before the body returns. Nor would these
  kills notice a decision that read the clock of the host that takes a run up in place of the times
  stored with it: that host starts before the deadlines its runs recorded, so both give the same
  answer. A fix would also call the timers that have come due, cut the library's write of the outcome,
  and start the next host after those deadlines.
- **Two counts in the tests that kill a durable host are not asserted, and one helper of theirs is too
  long.** In `packages/server/test/durable/interruption/kills.test.ts`, "a run killed between its mark
  and its end keeps that mark and then ends" never looks at what the restart that writes the mark
  loaded or began: a server that read the revisions before it decided passes it, and only the test
  beside it fails. The healthy control of `hostToKill`
  (`packages/server/test/support/durable/killed.ts`) asserts a revision read and a sandbox, and no
  count of leases or steps, though both counters work. `durableProcess` in
  `packages/server/test/support/durable/child.ts` has 59 lines, where a function is to have 40. A fix
  would assert that the marking restart did nothing, add the two counts to the control, and split the
  helper.
- **Three properties of the preparation of saved tasks have no test that fails for them.** The tests
  under `packages/server/test/saved/prepare/` give options as plain objects only, never one without a
  prototype. With the limit of a product at 32 MiB in place of 16 in
  `packages/server/src/saved/prepare/product.ts` every case passes, since the one case of a product
  over the limit takes the limit from the code. And with the authored bytes handed to the process
  without a copy (`worker/preparer.ts`) every case passes too. The code is right in all three. A fix
  would add the cases.
- **The checks of saved versions were never shown against a live tool server.** The tests give the
  interfaces of outside tools by a stand-in for `ContractSource`. A test with a local MCP server would
  show that the listing of a connection reaches a check as the interface that its evidence names.
- **Two properties of the decisions of a preparation have no test that fails for them.**
  `claimMember`, `finishClaim` and the other decisions in
  `packages/server/src/saved/prepare/attempt/decisions.ts` call `lockHeads` first. Removing a call
  passes the tests of `packages/server/test/saved/prepare`, since none of them runs a second
  transaction against a decision that is under way. And `returnClaim` gives a claim that is released
  the failures that it began with. With none in their place every test passes, since no test returns a
  held claim after a failure, and a runner that answers `busy` between failures would then keep the
  wait between attempts from growing. The code does both rightly. Tests would hold the lock in
  another session and show that the decision waits, and return a held claim after a failure.
- **No test ends a host while the commit of a local change is in flight.**
  `packages/server/test/durable/host/local-writes.test.ts` kills the host before the commit is sent,
  after it is confirmed and after the result is stored. The lost answer to a commit is shown by ending
  the session, and by a session wrapper that fails after a real commit
  (`packages/server/test/durable/changes/`). Grants are shown on rows of a fixture. A reviewer held a
  real commit open with a deferred constraint trigger that sleeps, and killed the host then: the next
  host ended the run as interrupted by an unanswered call, the write was there once, and one call had
  been dispatched. A fix would add that as a test.
- **Some rules of the launch and the close of the durable runs have no test.** They are in
  `packages/server/src/durable/runs.ts` and what it calls. Of a launch: one whose connection for local
  changes never answers is given up, a failed one leaves none of these connections, an empty epoch is
  refused, and runs that are held open none. Of a close: the wait before a launch counts as good is
  called off, and one that cannot delete the mark of its launch says so and still ends. Each had a test
  that guarded against a fault nobody has made. A fix would be a test of the rule that is touched next.
- **Five guards of a local change of a durable run have no test that reliably fails for them.** In
  `packages/server/src/durable/discovery/dispatch.ts` the last look before the commit (`refuse`) can
  be emptied, and the stop of the run on an `OwnerLostError` can be removed; in
  `packages/server/src/durable/changes/tools.ts` the lock of the held leases before the entry can
  go, and a claim can lock the held keys alone and leave the keys it asks for to `claimLeases`; and
  in `packages/server/src/durable/changes/owner.ts` the condition `status = 'PENDING'`. Every test
  passes with each of the first four. With the last, "one of two claims of a key wins it, and two
  that lock each other's keys both end" in `packages/server/test/durable/changes/leases.test.ts`
  fails by a deadlock (`40P01`) in some runs and passes in others. `stayOwner` stops a run that lost
  its owner first, and the library clears the owner's token when a run ends, so two of the five are
  second safeguards. Without the lock of the held leases a cancellation can wait for a lease. With
  the held keys locked alone, two claims that each hold what the other asks for wait for each other
  until the database ends one of them as a deadlock, and only a barrier between the two locks would
  make a test show that in every run. A fix would add a case for each, first the one for `refuse`,
  which alone has no other layer behind it: a policy revoked or a time ended while the change waits
  and before the abort arrives, a change of an entry while another holds one of the run's leases,
  and two claims that cross, held at the first lock.
- **The tests of local writes across a killed host have a process harness of their own.**
  `packages/server/test/support/durable/local-writes-process.ts` and parts of `local-writes-host.ts`
  repeat what `process.ts` and `hosted.ts` beside them do: they start the process, route its requests,
  take its answers and clean up, with four casts to `never`. A reviewer replaced them by a `writes`
  command of `process.ts` with `durableProcess`, `startRun` and `hostedOutput`, about 70 lines fewer,
  and every test passed. A fix is that replacement.
- **Three rules of the API document are not checked for what is not served yet.** In
  `packages/api/test/document.test.ts` the rules that an answer is an object, which of its properties
  can be missing, and that every object says what else it may hold read only the document that the
  server serves. An operation marked `x-internal` can break them until it loses that mark, and the tests
  fail then. A fix would hold both documents to the rules.
- **The tests that a driver sends a call once do not see a repeat that comes after the next call.**
  `packages/driver-http/test/request/sends-once.test.ts` and
  `packages/driver-mcp/test/client/sends-once.test.ts` count what the server received when the lost
  call has failed and again when the next call has answered, and the server then closes. A repeat that
  nothing waits for and that is sent later passes every test: in a reviewer's trial from the next turn
  of the event loop for HTTP, and from a few milliseconds after the loss for MCP. Nothing in the
  drivers, the SDK or the client that they send with sends such a repeat today. A fix would end each
  test at a point where the client can have nothing left to send, such as
  the close of a client that the driver owns, or wait a fixed time before the last count.
