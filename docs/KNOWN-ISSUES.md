# Known issues left open

Defects and gaps we know about and have decided not to deal with yet. An entry says what happens,
when it bites and what a fix would be. Remove the entry in the commit that fixes it.

Handling of an edge case goes here rather than into the change that found it, unless the case is
common in real use. Planned features belong in [ROADMAP.md](ROADMAP.md), not here.

## Core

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

## Drivers

- **A `drained` callback that throws ends the host's process.** The TypeScript driver's sandbox
  calls the callback it is given from the worker's message handler
  (`packages/driver-typescript/src/sandbox/reports.ts`), outside the promise that `runSandbox`
  returns, so a throw there is caught by nothing. Core's own callback does not throw. A fix would
  fail the run instead.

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
