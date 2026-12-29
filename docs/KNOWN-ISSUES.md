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

## Console

- **A name of `.` or `..` in a request path is not kept on its route.** The console escapes each
  name with `encodeURIComponent`, which leaves `.` and `..` as they are, and the browser then
  resolves them: a run ID of `..` requests `/` instead of `/runs/..`. It bites an address typed or
  linked with such a name. Escaping cannot fix it; the console would have to refuse those two names
  before it builds a path.
