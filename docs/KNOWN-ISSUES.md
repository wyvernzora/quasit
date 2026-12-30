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
- **A driver that changes an error after throwing it can make a repeated evaluation differ.**
  `evaluateRun` reads the code of a failed task's error after the task's calls have ended. If the
  error object changes in between, the recorded close of the task depends on how long that took,
  and a repeat over the same journal can stop with `ReplayError`. It bites only a driver that runs
  task code in the engine's own process and hands over the task's own error object; the TypeScript
  driver builds its errors on the host side of its worker. A fix would read the code when the error
  is caught, in `packages/core/src/invocation/execute.ts`.
- **An output that holds one object in two places can make a repeated evaluation differ.** The copy
  a task is handed keeps that sharing, and JSON text does not. A task that changes the object
  through one place sees the change through the other the first time, but not on a repeat answered
  from stored JSON, which can then stop with `ReplayError`. It bites only a driver that runs task
  code in the engine's own process, with a journal that answers a first `record` with the object
  `write` made instead of its stored form. A fix would copy an output through JSON text in
  `packages/core/src/journal/outcome.ts`.
- **A journal does not tell the empty inputs of a refused call apart.** A call whose input is `0`,
  `false`, `""` or `null` is refused, and its step is named without the input
  (`packages/core/src/journal/open-call.ts`). A repeated evaluation therefore accepts a task that now
  sends another of those values, where it should stop with `ReplayError`. The call is refused either
  way. The values count different bytes against the run's limit, so a repeat of a run within a few
  bytes of that limit can end differently. A fix would keep every input that is not `undefined`.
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

## Drivers

- **A `drained` callback that throws ends the host's process.** The TypeScript driver's sandbox
  calls the callback it is given from the worker's message handler
  (`packages/driver-typescript/src/sandbox/reports.ts`), outside the promise that `runSandbox`
  returns, so a throw there is caught by nothing. Core's own callback does not throw. A fix would
  fail the run instead.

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
- **The durable run library leaves three gaps.** In `packages/server/src/durable/`, `start` and
  `result` find a run by its ID alone, also one of another application in the same database; `close`
  waits without limit for a query under way; and the library writes its warnings as plain text, not
  as JSON lines. The server does not use this code yet; the gaps bite once it does.
- **A durable run that cannot read its saved steps keeps its place in the queue.** It waits until the
  database answers (`packages/server/src/durable/journal/saved-steps.ts`). With as many such runs as
  the queue has places, 10 by default, no other run begins until then. It bites when the table of
  steps stays locked or too slow to read while the rest of the database works. The server does not use
  this code yet. A fix would give up the place while the run waits.
- **A durable run can end for good on a failure of the database that would have passed.** The
  library retries a lost connection only for the kinds it knows. A host name that does not resolve
  at all or a broken pipe is an error of the run. So is a statement the database cancels by its own
  `statement_timeout` while the run asks whether it was cancelled, and a read of the saved steps that
  the database's `lock_timeout` ends. The run is then stored as failed, or stays pending with nothing
  evaluating it until the next launch when that failure cannot be stored either, though no task or
  tool of it had run. It bites where the database is reached by a name that can stop resolving, or
  its role has a statement or lock timeout. The server does not use this code yet. A fix would try
  again after these, as after the query timeout, wherever the query changes nothing.
- **A durable run resumed while an attempt waits for its saved steps can run a tool twice at once.**
  Between two tries the waiting attempt only asks whether the run is cancelled, not whether it still
  owns it. A run that is cancelled and resumed within one pause, up to 90 seconds, is pending again
  when the old attempt wakes, which then repeats the new attempt's saved steps and begins the first
  tool that is not saved, while the new attempt may be running the same one; only one result is
  kept. Nothing in the server resumes a run, and the server does not use this code yet. A fix would
  compare the run's owner with the attempt's own after each pause
  (`packages/server/src/durable/journal/saved-steps.ts`).
- **Stored task revisions are never deleted.** Admission keeps each revision a run reaches in
  `quasit_task_revisions` (`packages/server/src/store/task-revisions/store.ts`), so the table only
  grows. The server does not admit runs this way yet. A fix would delete the revisions no run needs.
- **A durable run is refused for names that a manifest's own depth limit would never let it record.**
  Admission counts the deepest path that a call can have under the host's `maxDepth`
  (`packages/server/src/durable/admission/names.ts`) and ignores a lower one in a manifest. It bites a
  task that binds a name of nearly 50,000 bytes below a manifest whose `maxDepth` is too low for the
  call to be made or recorded there. A fix would carry the manifests' limits along the walk.
- **An input nested deeper than core reads is admitted, or refused for its size.** Core reads 256
  levels. With 257 to 998, admission stores the run's revisions and answers, and core refuses the input
  at launch with "Expected JSON data". From 999 levels on the refusal says that the run or its input
  cannot be recorded in so many bytes, though its size is not the cause, and a few thousand levels
  exhaust the stack as the input is copied, so admission fails with a `RangeError`. A test plan can do
  that too. A fix would check the nesting by core's own rule before
  `packages/server/src/durable/admission/admit.ts` copies anything.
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
- **A host tool that writes is refused only once it is on the list.** `writers.ts` in
  `packages/server/src/engine/tools/` names the writers by hand, and its test builds the tools from the
  two factories of today. A writer from another factory in `packages/server/src/engine/open.ts` would
  be admitted to a durable run. A fix would have every host tool declare whether it only reads, as
  `kv/get` and `kv/list` do, and refuse the rest.
- **A durable run that loses its owner right after the check still makes its call.**
  `packages/server/src/durable/discovery/dispatch.ts` asks whether the attempt owns the run just before
  it executes a tool. Another execution that takes the run over between the answer and the effect makes
  the same call again, and only one result is kept. The server does not use this code yet. A fix would
  have the effect itself refuse an attempt that is no longer the owner.
- **A check of a durable run's owner that fails ends the run for good.** Any error of the function that
  a host gives for it, other than the library's own that the run was cancelled or taken over, is taken
  as a failure of the run, which is stored as `internal`, or under the error's own code where it has one
  of Quasit's, which reads as an outcome of the run itself
  (`packages/server/src/durable/discovery/list.ts` and `dispatch.ts`). It bites when the database fails
  for a moment at a check. The server does not use this code yet. A fix would try such a check again.
- **A durable run waits for a check of its owner for as long as that takes.** The time that its sources
  have to list their tools does not bound the check before they are asked, nor the one after
  (`packages/server/src/durable/discovery/list.ts`). It bites when the database does not answer: the
  library tries again, so a limit on one query or connection does not end the wait, and the discovery
  goes on past its time until the check is answered. The server does not use this code yet. A fix would
  give the check a time of its own, after which the attempt ends without an outcome.
- **A system clock that is set moves the end of the time a durable run's sources have.** After the
  first check of its owner the discovery compares the wall clock with the moment its time ends
  (`packages/server/src/durable/discovery/list.ts`). A clock that jumps past that moment during the
  check has every source recorded as `unavailable` though none was asked, and the run keeps that record.
  A clock set back during the check, with a timer that is late as well, has the sources asked after
  the time ended; what they answer is true and is recorded as listed. A run without any time asks
  nothing either way. The server does not use this code yet. A fix would measure the time with a clock
  that only goes forward at its own pace.
- **A source that holds the process does not keep the next from being asked.** The sources of a
  durable run are asked one after the other without a look at the clock between them
  (`packages/server/src/durable/discovery/list.ts`), so if asking one keeps the process busy past the
  time that all have, the others are asked all the same and what they answer at once is recorded as
  listed. The server's drivers hold the process for about a millisecond at most, which a new session
  of an MCP connection takes to build its client. A fix would compare the clock before each source.
- **A test run of a durable run can answer for a tool that the server does not have.** A name beside the
  server's own tools, such as `kv/gett`, is recorded as a source that is unavailable
  (`packages/server/src/durable/admission/terms.ts`). A run that binds no real tool of that namespace
  then takes it for a lost source, and its test plan can answer it. Any other run fails for the missing
  tool. It bites a misspelt binding, which a test run does not show and a real one fails on. The server
  does not use this code yet. A fix would refuse such a name at admission.
- **A durable run gets its whole time again at each attempt.** The time that its sources take to list
  their tools, at most 30 seconds, is not taken from its `timeoutMs`, and core starts its timer anew
  each time the run is taken up (`packages/server/src/durable/evaluation.ts`). A run that is restarted
  often can go on for longer than its limit, up to the time that the library gives it. The server does
  not use this code yet. A fix would record when the run began and give an attempt what is left.
- **Each call that a durable run makes to a connection lists the connection's tools first.** So the tool
  is checked against what was recorded over the very connection that executes it
  (`packages/server/src/durable/discovery/dispatch.ts`). It costs a request, or several where the list has
  pages, for each call to an MCP server; an HTTP connection lists without one. The server does not use
  this code yet. A fix would let calls share a list for as long as the connection stays the same.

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
- **The deployed commit's load error is named without the task's set.** When the deployed commit
  itself holds a task that does not load, a workflow's page and the connections list say "The tasks
  could not be read" with the file as the task's own page names it, `b/task.yaml` for
  `tasks/ops/b`, and nothing beside the message says which set. It bites two sets that each hold a
  task of that name. A fix would name the whole directory there
  (`packages/web/src/tasks/working.ts`).
- **The Problems strip can say "Reading the check…" while nothing is read.** While the list of
  tasks cannot be read, as when `mounts.yaml` does not parse, the strip of a task takes no answer of
  the check as current: it shows the last problems under "Reading the check…" for as long as the
  reads fail, though the check has answered. The page says above it that the tasks could not be
  read. On a working tree, a task repaired on disk can also show its old error as current for the
  moment between the check's answer and the list's. A fix would word the strip for a list that
  cannot be read (`packages/web/src/task/code/problems.ts`).
- **A publish from another window closes an open description field.** A save after it is refused, the
  console reads the draft again and finds the new commit, and the task's page is made anew: the field
  is gone with the text typed into it, and nothing says that it was not saved. It bites when another
  window publishes while a description is being typed. The reset is in
  `packages/web/src/draft/store.ts` and `packages/web/src/tasks/working.ts`; a fix would keep the
  typed text outside the page, or say in a toast that it was not saved.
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
- **The pencil of a description can take the focus when its task loads again.** Once a description
  field has closed, its pencil is to take the focus back, and that stays so until the focus leaves
  the pencil. When no pencil is there to lose it, a pencil made later takes the focus from wherever
  it went meanwhile: the field was closed while the task did not load, or the task stopped loading
  while the pencil held the focus. Both need a `task.yaml` broken while the field or its pencil has
  the focus, as from another window (`packages/web/src/task/description/line.tsx`). A fix would give
  the pencil the focus only at the moment the field closes.
- **A description typed back to what the header shows is not saved.** A field that holds the text it
  opened with only closes, so that a field nobody typed in takes back nothing. The header can show
  an older text than the file holds: after a save whose answer was lost, or until the list of tasks
  has been read again. Typing that older text back and saving then closes the field without a
  request or a word, and the draft keeps the newer one. Typing any other text first, or reverting
  the task, gets around it. A fix would compare with the file once it has been read.
- **A cancelled replay goes on running on the server.** The server cannot stop a run, so cancelling
  the replay of a saved case in the page only stops watching it. Cancelling and starting again
  several times leaves several runs going at once, and the server has no cap on them. Each keeps
  using the server, and an inference session when its task opens one, until it ends or its own time
  limit ends it. A fix would cancel the run on the server, once runs can be cancelled.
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
- **A limit above what the server allows is stored and has no effect.** A task's Limits panel takes
  any time or number and says nothing of the server's own limits, of which a run gets the lower
  (`packages/core/src/budget/limits.ts`). A timeout of `2h` on a server that allows 30 minutes is
  published as written, and the run still ends after 30. The panel does not compare what is typed
  with `server.limits` of the settings, which the console has read, and the server does not tell the
  default it uses for a limit they leave out. A fix would compare with the former and have the server
  answer the latter.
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
  error, when the tab is shown again. A fix would write when the field is left.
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
- **The Contract panel's chip takes a key without a value for a missing one.** Both show as an empty
  box, and the chip compares what the boxes show (`packages/web/src/task/contract/edit.ts`): a draft
  that only adds `output:` to the file reads "Same as Published, in draft". It bites whoever adds or
  removes such a key in the Code tab. A fix would also compare which keys the files have.
- **The Limits and Contract panels are missing while any published task is broken.** The server
  answers no deployed files while a deployed task does not load, and both panels then show only that
  the files could not be read, on every task's page, also when the draft holds the task's `task.yaml`
  (`packages/web/src/task/manifest/file.tsx`). It bites until the broken task is repaired, which the
  Code tab, which shows the draft's file, still allows. A fix would show the panels over the draft's
  file, under the failure, as the Code tab does.
- **A tab before `#` at the end of a schema keeps it out of the Contract panel.** A schema whose last
  line belongs to a text written with `|` and reads as a tab and a `#`, as `\t# value` does, is taken
  for a comment after the schema (`packages/web/src/manifest/places.ts`), so the panel shows no boxes
  and says to edit the file in the Code tab. A comment after a schema that begins with a tab is left
  out of the box and stays when the schema is cut. A fix would tell a comment from a text's line by the
  parsed document.
- **The box for a whole `task.yaml` goes away while it is typed in.** The Contract panel shows it only
  while the file does not parse, so the keystroke that repairs the file replaces it by the two boxes,
  and the focus is lost. It also writes every line break as the file's first one, so a file that mixes
  them has more lines changed than were typed in. It bites whoever repairs a file there and types on.
  A fix would keep the box until the focus leaves it.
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
- **A limit's field that was just cleared goes away when the window loses the focus.** The field of a
  limit other than the timeout stays without its limit only while it has the focus, and another
  window or browser tab takes that as another field does (`packages/web/src/task/limits/panel.tsx`).
  The limit can then be put back only in the Code tab or by reverting the task. It bites whoever
  clears a field and looks the new number up elsewhere. A fix would keep the field until the focus
  goes to another part of the page.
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
- **The toast says a removed grant applies when you publish though nothing is left to publish.**
  Removing a grant that only the draft added gives Published's text again, so the file leaves the
  draft, and the toast still ends in "It applies when you publish."
  (`packages/web/src/task/may-call/control.ts`). It bites whoever adds a grant and takes it back on
  the Overview tab. The other way round is the same: granting again, with the picker, what the draft
  had removed says "Granted … in the draft." though the file has left the draft
  (`packages/web/src/task/grant-tool/grant.ts`), and so does "Grant to a task" for each such file
  (`packages/web/src/task/grant-to-task/grant.ts`). A fix would say that the grants are as
  published again.
- **A grant changed in the draft is missing on a server without `--overlays`.** Such a server
  lists Published's tasks, and the Overview tab leaves out a grant whose alias the draft's
  `task.yaml` does not have, or has for another target
  (`packages/web/src/task/may-call/edits.ts`), so with its only grant renamed a task "is granted
  no tools"; one added in the draft is not shown either, and of two entries the draft gives one
  alias only the last keeps a box. The page says over it that the tasks may not be up to date. On
  any server the column says "Nothing: it is granted no tools." for about a second after a task's
  first grant, until the draft is stored and its tasks are read again. The same holds under
  **Started by** for a task granted to others: its new callers show when that list has them, on a
  server without `--overlays` only after a publish. A fix would take the grants from the draft's
  text.
- **Two grants of one target have controls of the same name.** Each box says its alias, but both
  controls read "Remove the grant for kv/get" to a screen reader
  (`packages/web/src/task/may-call/control.ts`), and the toast does not say which one went; two
  granted tasks with one last name read alike too. It bites a task that binds a target twice. A fix
  would add the alias to both.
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
- **The picker of tools offers a namespace that the server refuses for some task names.** It fills in
  the last segment of the task's name (`packages/web/src/task/grant-tool/tool-picker.tsx`), while a
  namespace starts with a lower-case letter or a digit and goes on with those and dashes, 64
  characters at most; the field itself takes any text that is not blank. A grant of a key-value tool
  to a task such as `ops/Send_mail` then goes into the draft, and only the check objects, with
  "Invalid pinned input" and the binding's alias, not a word about the namespace. It bites whoever
  does not change the field. A fix would fill in a valid name and refuse any other in the field.
- **Two grants of one target have notes of the same words.** The Problems strip names a grant the code
  never calls by its target alone, with no line, so for a task that binds `kv/get` twice neither note
  says which one it is about (`packages/web/src/task/code/problems.ts`). A fix would add the alias, or
  find the line of the binding.
- **The two pickers of grants are cut off in a narrow window.** They are as wide as the overview's
  columns, which have fixed least widths, so at 1,024 pixels the filter and the Cancel button are
  partly out of view until the page is scrolled sideways. A fix would let the columns shrink or stack.
- **A note about a grant never called can be out of date.** The Problems strip keeps the notes of
  the last check while a newer one is read, as it keeps other problems, so right after a call is
  typed the note still says the code never calls the grant; and it names the target by the list of
  tasks, so after a binding's target is changed under the same alias it names the old one until that
  list is read again (`packages/web/src/task/code/problems.ts`). A fix would hold the notes back
  until the check of the text shown has answered, and name the target from the file's text.
- **The picker of tools offers a task that would call back, right after the grant that makes it
  so.** "Would call itself" comes from the list of tasks, which is read again about a second after
  a write, so with B just granted to A, from either task's page, B's picker still offers A
  (`packages/web/src/task/grant-tool/offered.ts`). The grant goes into the draft and the check then
  says "Cyclic tool binding". A fix would follow the grants of the draft's text, as the picker of
  "Grant to a task" does.
- **"Grant to a task" goes by the draft that was, right after a revert.** It reads what a task binds
  from the draft's text where the draft holds the file and from the list of tasks otherwise
  (`packages/web/src/task/grant-to-task/offered.ts`), and after a revert that list still tells of
  the draft until it is read again. So where the draft had removed A's grant of B, B's picker offers
  A for that moment, and the grant gives A a second binding of B, as `b-2`; a task that the revert
  made reach this one again is offered too, and the check then says "Cyclic tool binding". A fix
  would read Published's text for a file the draft does not hold.
- **A picked card that goes off is picked again when it comes back.** Both pickers keep the names
  picked and only leave out those not on offer (`packages/web/src/task/grant-tool/picker.tsx`), so a
  target that another change turns off and on again while the picker is open returns picked,
  without a click. The footer names it. A fix would drop a pick once it is off.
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
- **Two picked tasks of one last name read alike in both pickers.** The footer and the toast name a
  task by its last segment, so `a/find` and `b/find` give "2 selected: find, find" and "Granted
  find, find to …", or "Granted … to find, find" (`packages/web/src/task/grant-tool/grant.ts`).
  The cards themselves stand under their sets. A fix would give the full name where two are alike.
- **"Grant to a task" does not say that the files could not be read.** When the read of Published's
  files fails, the title of the button that is off leads to the Code tab, as it does for a file that
  cannot take the grant, and they are read again only once no card is picked and one is picked anew
  (`packages/web/src/task/grant-to-task/task-picker.tsx`). The Limits panel below names the failure,
  unless the task has no `path`. A fix would say why in the picker, with **Try again**.
- **A new workflow of a deeply nested task starts in a folder the server refuses.** It is filed in the
  task's set (`packages/web/src/workflow/config/drafts.ts`), and a folder has at most eight parts, so
  for a task whose set has nine or more the save is refused with "Expected 1 to 8 parts joined by /"
  until another folder is chosen. A fix would cut the set to a folder the server takes.
- **The page of a new workflow does not take the focus.** The console's design puts it in the
  **Name** field; the page leaves it nowhere (`packages/web/src/workflow/new.tsx`), so a person on
  the keyboard starts again from the top of the page. A fix would focus the field as the page opens.
- **A new workflow's page keeps its form between two addresses of one task.** The address without a
  folder, which files the workflow in the task's set, and the one with an empty folder, which leaves
  it unsorted, count as one page (`packages/web/src/workflow/new.tsx`), so going from one to the
  other by the address bar keeps the first one's folder. No link of the console does that. A fix
  would tell the two apart.

## Build

- **`package.json` accepts Node.js releases that read JSON wrongly.** On 24.15.0, parsing
  `{"a":1,"\\":1}` and then `{"a":1,"\n":1}` gives the second object the first one's key. It bites
  data with escaped keys on such a release. A fix would raise the lowest version in `engines` to one
  shown to be free of it.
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

- **The durable journal's tests leave one gap in the saved steps, never two.** A task that makes
  three calls at once and is killed leaves one. A fault that drops the saved positions after a second
  gap, as four calls at once leave, passes `packages/server/test/durable/evaluation.test.ts`. A fix
  would give the test's task a fourth call.
- **Some rare paths of the console's sender have no test.** In `packages/web/src/api/client.ts`: a
  body that is neither JSON nor empty, a `TypeError` thrown while an answer's JSON is read, a body
  that fails to arrive on a refused answer or for a reason other than the deadline, and how long the
  deadline of a `POST` without a body is. A change to one of those passes the suite.
- **Some request details of the console have no test.** The cursor of a task's history pages
  (`packages/web/src/task/history/use-pages.ts`), the commit of a commit's files
  (`packages/web/src/task/history/commit-files.ts`), the limit of a workflow's live runs
  (`packages/web/src/workflows/use-live.ts`) and the overlay sent with a check
  (`packages/web/src/draft/check.ts`). The tests of those screens replace the request.
- **A test of core's journal fails on a very slow machine.** "takes a report while a call of the
  task is under way, though none of them waits" (`packages/core/test/journal/turns.test.ts`) keeps a
  tool of 500 ms inside its helpers' bound of one second. It passes with each of its three tasks
  started 90 ms late and fails with "Still pending after a second" when each starts 200 ms late. A
  fix would give that test a longer bound.
- **The drivers' test journals name `-0` and `0` alike.** The journals in
  `packages/driver-typescript/test/support/journal.ts` and
  `packages/driver-inference/test/support/journal.ts` name a step with `JSON.stringify`, which loses
  the sign of a zero, where a journal must give any two steps that differ different names. No test
  of either driver passes `-0`; one that did would not see the difference.
- **No test renders the console.** The suite has no DOM, so what a component shows, its effects, where
  the focus goes and how the hooks are wired to the stores are not covered; the tests call the
  functions beneath. A fix would add a DOM environment for `packages/web/test`.
- **No test shows when the time of a durable run's sources ends, but for two values.** The tests in
  `packages/server/test/durable/discovery/list.test.ts` compare the clock at no time at all and at
  exactly the default of 30 seconds. A fault that ends the time at half of it, or that ignores a
  lower time of the run or of its root task, passes them. A fix would give the test of a busy process
  a time of 8 seconds, asked at 7,999 ms and not at 8,000.
- **No test shows that a connection's kept entry is copied in depth.** The test in
  `packages/server/test/connections/identity.test.ts` changes only the entry's address in place. A
  copy of the first level alone (`packages/server/src/connections/slot.ts`) passes it, and would keep
  a secret's name that is changed in place. A fix would change the name of the secret in that test.
- **Two paths of a durable run's sources have no test.** A live call that stops passing its signal to
  the list of its source (`packages/server/src/durable/discovery/dispatch.ts`) passes the suite, though
  a list that hangs would then keep its lease past the run's time. So does a discovery that no longer
  leaves a run whose owner is lost during a close to its new owner
  (`packages/server/src/durable/discovery/list.ts`). A fix would add a list that ends only when it is
  aborted, and an owner lost while the lists are closed.
- **Some tests show that nothing happens by waiting 500 ms.** On a slow machine the thing could come
  later and the test would still pass: `queue.test.ts`, `local-change.test.ts` and two files of
  `start-up/` in `packages/server/test/durable/`. A fix would wait for an event that comes after it.
- **A stale generated file has no test.** `packages/api/test/generate.test.ts` covers a file that was
  edited or is missing, but not one left in `packages/api/src/generated/` that the document no longer
  produces. The check in `packages/api/scripts/generate.mjs` does look for it.
- **The health tests can meet another program's port.** On macOS a server on every interface can be
  given a port that another program holds on `127.0.0.1`, and the test then reaches that program. The
  test of a refused connection also counts on its port staying free. See
  `packages/server/test/server/health-check.test.ts`.
- **The client's default time limits have no test.** Those of a check, of reading and applying settings
  and of listing contracts (`packages/client/src/`). The tests of a check and of listing pass a shorter
  limit of their own, so a change to a default passes the suite.
