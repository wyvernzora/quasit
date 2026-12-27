# @quasit/client

The command-line client of the server's [HTTP API](../server/README.md#http-api). Every authoring
operation is an operation of the server, so the client holds no logic of its own: a command sends
requests and prints the answers, `check` also writes the answer's generated types, `run` waits
for the run it starts and `publish` replays the saved cases before it sends the checkout's changes as a draft. The `quasit` executable of [`@quasit/server`](../server/README.md)
runs the client's commands, and the package depends on Node, on `yaml`, which reads the `name` of
a task's manifest and a settings file, and on [`@quasit/catalog`](../catalog/README.md), whose
rule for a case file it reads and writes cases by, so the client and the server judge a case alike.

## List what a workspace can call

```sh
quasit list [--server <url>]
```

The command asks a running server for [`GET /contracts`](../server/README.md#http-api): every task,
every tool of the server's own and every tool of each connection, with its contract, the connections
that could not be asked and the connection tools whose contract does not compile. It prints the
answer's JSON to stdout, indented by two spaces and followed by a newline, and exits with status 0.
`--server` defaults to `http://127.0.0.1:8081`, where the
[container image](../server/README.md#run-in-a-container) serves the API.

The URL must be `http:` with the host `localhost` or `127.0.0.1` and no user or password, because the
API listens on the loopback interface only. Any other URL is refused before a request is sent, and a
redirect is not followed, so the command never sends a request anywhere else. The whole answer must
arrive within 30 seconds; it is read into memory, with no limit on its size but that deadline. It
is printed only when it has the shape of a listing, down to each field of each tool, so a value
the command does not know, such as a `schemaTier` other than `"foreign"` or a `readOnly` other than
`true`, fails it.

Descriptions and schemas come from tasks and connections. JSON leaves DEL, the C1 controls and the
bidirectional controls unescaped, and a terminal can act on them, so the command prints each as a
`\uXXXX` escape. The output is still JSON and reads back as the same listing.

Everything but a listing exits with status 1, prints one line to stderr and nothing to stdout:

| Line                                                                                  | When                                                                                                                 |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `Usage: quasit list [--server <url>]`                                                 | An unknown flag, an argument that is not a flag or `--server` without a value                                        |
| `The server must be an http: URL on localhost or 127.0.0.1, with no user or password` | The URL is not one of those                                                                                          |
| `No complete answer came from <origin>`                                               | Nothing could be reached there, or the whole answer did not arrive within the deadline                               |
| `The server answered <status> <code>`                                                 | Any status but `200`, with the API's `code` when the body has one, such as `The server answered 503 unavailable`     |
| `The server's answer is not a list of contracts`                                      | A `200` whose body is not the JSON of a listing                                                                      |
| `The answer could not be written to stdout`                                           | The reader of stdout went away before it had the whole listing; the `quasit` executable prints it, not `listCommand` |

## Check a workspace

```sh
quasit check [--server <url>] [--workspace <dir>] [--types <dir>]
```

The command asks a running server for [`POST /check`](../server/README.md#http-api), which checks
every binding of every task and type-checks every TypeScript task without running anything, and
prints the answer's JSON without its `types` and its `references` as `list` prints a listing, with
the same escaping of terminal controls. Its `unreferenced` lists each binding of a TypeScript task
that is granted and never referenced in the task's code, as `{ file, alias }`; like `unverified`,
it is no problem. It exits with status 0 when the answer is `ok`, whatever `unreferenced` holds, and
with 1 when it holds diagnostics. It shares the URL rule, the refusal of a redirect and the failure lines of `list`;
its deadline for the whole answer is 120 seconds, since a check may wait in line behind another
and then work for a minute. A `200` that does not have the shape of a check fails with
`The server's answer is not a check`. `--workspace` names the checkout whose changes are
[sent](#send-a-checkouts-changes) to a server that runs a commit, and defaults to the current
directory.

`--types <dir>` names the root of a checkout of the workspace, and the command writes each
generated declaration the answer holds there before it prints. The paths come from the server, so
each is checked before anything is written, and one that fails stops the command with
`The server named "<path>", ...` and the reason, with nothing written. A path must be `tasks/`, then
one or more directory names as the catalog accepts them, then `types.d.ts`; its
directory must already exist, lie inside `<dir>` once every symbolic link is resolved, and hold a
`task.ts`. No directory is created. Each file is written beside its final name and renamed over
it, so a reader never sees half of one. A `types.d.ts` under `tasks/` that the
answer no longer holds is removed when its first line is the marker the server writes,
`// Generated by quasit check from task.yaml. Do not edit: it is rewritten.`, and left alone
otherwise. The search for such files starts at `tasks/` only where it resolves
inside `<dir>`, and follows no symbolic link below it, so nothing outside `<dir>` is removed. When the answer holds no types and is not `ok`, as when the workspace does not load,
nothing is removed, so a broken checkout keeps its generated files until it loads again.

## Try a task

```sh
quasit run <task> [--server <url>] [--workspace <dir>] [--input <json> | --input-file <path>]
                  [--case <name>] [--live <target>]... [--save-case <name>]
```

The command starts a [test run](../server/README.md#test-runs) of `<task>` with
[`POST /runs`](../server/README.md#http-api), so every host and connection call is refused unless
`--live` names its target, as `<target>` or `<prefix>/*`, or a case answers it. There is no flag
for a normal run, whose effects are on; send `POST /runs` without `test` for that, as with `curl`.
`--input` gives the input as JSON and `--input-file` reads it from a file; either must be an
object whose numbers are finite, and the input defaults to `{}`. `--case <name>` reads the task's [case](#cases) and runs
with its input, live targets and answers: `--input` or `--input-file` replaces its input and each
`--live` adds a target. `run` does not compare the output with the case's `expect`.

It prints `Started the run <runId>` to stderr as soon as the server has admitted the run, then reads
[`GET /runs/<runId>`](../server/README.md#http-api) until the run is no longer `running`, with no
overall deadline, since a run may take up to 30 minutes. Each read has 30 seconds, and the reads
start 100 ms apart and back off to two seconds. A read that fails is tried again, and only five
failures in a row end the command, with a line that names the run so it can be read later.
Interrupting the client leaves the run running on the server. Once the run has ended, the command
prints the answer of `GET /runs/<runId>`, the run and every event of its trace, as indented JSON
with the escaping `list` uses, and exits with 0 when the run succeeded and 1 otherwise. A test run
records the conversation of every inference task that runs, so the trace shows what each model was
told and answered, and a refused call shows as a call with `mode: "refused"` that failed with
`tool`.

`--workspace` names the root of a checkout of the workspace and defaults to the current directory.
It is read to find a case and to [send its changes](#send-a-checkouts-changes). A task's cases are found by its directory, `tasks/<task>/`,
when it holds a `task.yaml`, and a case of a directory whose manifest gives
another `name` is refused, since it would run that other task; a manifest that is not YAML is left
to the server, which refuses it. No directory from the workspace
down to the case file, nor the file, may be a symbolic link, so no case is read or written outside
the workspace. The URL rule, the refusal of a redirect and the failure
lines of `list` apply to every request, and a usage error prints the command's usage line.

## Cases

A case is a test run of a task kept in a file beside the task's own,
`<root>/<task directory>/cases/<name>.json`, where both catalog readers skip it and the server
never runs it: the server lists, keeps and publishes case files as [overlays](../catalog/README.md#overlays)
carry them, and the client replays them. The name is lowercase ASCII letters, digits, `-` and `_`, starting with a letter or
a digit, so a case cannot lie outside `cases/`. The file holds one JSON object:

```json
{
  "input": { "id": "T-1" },
  "live": ["tickets/get"],
  "answers": {
    "tickets/classify": [{ "input": { "message": "..." }, "output": { "category": "order" } }]
  },
  "expect": { "routed": true }
}
```

`input` is the run's input and defaults to `{}`. `live` and `answers` are the members of the
run's [`test`](../server/README.md#test-runs) and default to none. `expect`, when present, is the
root output the run must produce. Any other member, or a number too large to be finite, such as
`1e400`, fails the case. The client checks only the
shape, by the [catalog's rule](../catalog/README.md#case-files), which the server applies to a case
an overlay carries; the server checks each target and answer when the case runs.

### Save a case

`run --save-case <name>` writes, after a run that succeeded, the case that replays it with nothing
live, as `cases/<name>.json` of the task, replacing a case of that name. Its `input` is the run's
input, its `expect` the root output, and it has no `live`. Its `answers` are built from the trace,
on the input each target received, the binding's `with` merged in, whatever the call's mode was:

- One recorded entry for each call of a host tool, of a connection tool, of an inference task and
  of a task that was itself answered. A TypeScript task that ran has none, since it runs again, and
  the calls it made are recorded instead.
- Nothing for the calls beneath a recorded call, which never happen when it is answered. A test run
  still binds their tools, and a connection that cannot list its tools binds each unanswered one as
  a tool whose calls are refused, so the case replays with the connection away.
- A call that failed has no output to record. It is left out with a warning on stderr that names
  its target, and on replay a tool call of it is refused, which fails it too. When another call of
  that target with an equal input succeeded, the warning says the case answers it with that
  output instead, and on replay it succeeds.
- A later call of a target with an input equal to an earlier one, as the engine compares inputs,
  is not recorded again. When its output differed, a warning names the target, since a replay
  answers both with the first.

The command refuses `--save-case` when the run did not succeed, after printing the run, and checks
the name and finds the task's directory before it starts the run. It checks the case it built by
the [catalog's rule](../catalog/README.md#case-files) before writing it, and writes none that the
rule refuses, such as a value another driver recorded deeper than a case may nest, failing with
`The case breaks the rule of a case, so no case was saved: <fault>`. The file is indented JSON with
a trailing newline and its members in the format's order, so it diffs well; every object inside
keeps the order of its members, since a task may read them in that order. When the request that
replays the case, its input and answers, is over 1,048,576 bytes, a warning on stderr says that the
server's `limits.maxBytes` must allow it. A root task that is itself an inference task always runs, so its replay still asks the
model. A saved case holds live data, what each service and model answered, and is committed with
the workspace: keeping secrets and personal data out of it is its author's job.

## Replay the cases

```sh
quasit test [<task>...] [--server <url>] [--workspace <dir>]
```

The command finds every `cases/*.json` of a task under `tasks/` of the workspace,
or only those of the tasks named, and replays them one after another, sorted by task and name. The
search starts at the workspace's real path, as git reads it, so a `--workspace` such as `link/..`
names the directory above the link's target. A
`tasks/` that is a symbolic link is not searched and the search follows no link below it, so
it reads nothing outside the workspace, and mounted tasks, which lie outside `tasks/`, have no
cases. Each case is a test run with the case's input and answers and no live target, whatever the
case names, waited for as `run` waits. It passes when the run succeeded and, when the case has
`expect`, its root output equals it as the engine compares inputs.

Each case prints one line, `ok <task> <name>` or `FAIL <task> <name>`, and a failure prints its
reasons below it, indented: the run that failed with its failure code and the target of the first
call that failed, the expected and the actual output, each with its keys sorted, or why the case
file could not be used. Whatever goes wrong with one case, such as a malformed file, one nested
deeper than a case may nest or a directory whose manifest names another task, fails that case only. A task or
case name holding a character JSON escapes is printed JSON-quoted, a failure code is printed only
when it has the API's shape, and every control in a reason is escaped, so nothing from the server
or the checkout acts on the terminal. The command exits with
1 when a case failed or a task named has no case, which it reports on stderr, and with 0 otherwise.
A workspace without a single case prints `No case was found under tasks/` and exits
with 0.

## Move the settings

```sh
quasit settings export [--server <url>]
quasit settings apply <file> [--server <url>]
```

The two commands move a server's [settings document](../server/README.md#settings), its workflows,
connections and server settings, to a file and from a file to a server. `export` asks for
[`GET /settings`](../server/README.md#settings) and prints its `settings` object, and nothing else,
as indented JSON with the escaping `list` uses, and exits with status 0. The answer's `version` and
`problems` are not part of it, and every workflow keeps its ID, so the output redirected to a file
has the format that `quasit serve --memory --settings <file>` and `settings apply` read. The format
is all they share: `apply` is a settings write, so the server refuses a file that holds an enabled
workflow or a connection that is broken on it and that it does not already hold unchanged, such as
an enabled workflow whose task its workspace lacks, while `serve --settings` starts with that
document and lists the workflow among its `problems`.

`apply` reads `<file>` as JSON or YAML, by the rules of a `--settings` file: JSON-compatible YAML
with string keys, finite numbers and no alias. It then reads the server's current `version` with
`GET /settings` and sends `PUT /settings` with that version and the file's content as `settings`,
which replaces the whole document: whatever the file leaves out is gone. The client does not check
the document; the server does, and its answer is the result. A stored document prints
`{ "version": <new version>, "problems": [...] }` as indented JSON and exits with status 0, whatever
`problems` holds, since the document is stored. A file that cannot be read fails with
`The settings file "<file>" could not be read`, and one that cannot be parsed with
`"<file>": Invalid YAML (<code>) at line <n>, column <n>` or
`"<file>": Expected JSON-compatible YAML with finite numbers and no alias`. The name is quoted as
JSON, so a control in it is escaped and the line stays one line. Neither line quotes the file's
content, in case an operator put a secret in it by mistake, and no request is sent for either.

Both share the URL rule, the refusal of a redirect, the deadline and the failure lines of `list`;
`apply` has the deadline for each of its two requests. A refusal prints one line on stderr and
nothing on stdout and exits with status 1:

| Line                                                                                                    | When                                                                                 |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `Usage: quasit settings export [--server <url>] \| quasit settings apply <file> [--server <url>]`       | No or an unknown subcommand, a missing or second file argument, or an unknown option |
| `The server answered 400 invalid: "<path and rule>"`                                                    | The server refused the document, with its message quoted as JSON                     |
| `The server answered 409 conflict: the settings changed after they were read, so run the command again` | Another write was stored between `apply`'s read and its write, so nothing changed    |
| `The server's answer is not a settings document`                                                        | A `200` of `GET /settings` without a whole-number `version` or a `settings` object   |
| `The server's answer is not a stored settings document`                                                 | A `200` of `PUT /settings` without a whole-number `version` or a `problems` list     |

## Send a checkout's changes

A server that [runs a commit](../server/README.md#run-a-commit) does not see the checkout the
client works in. So `check`, `run` and `test` first ask
[`GET /commit`](../server/README.md#http-api) which commit the server runs, and when it names one
they send the checkout's difference from it as the request's
[overlay](../catalog/README.md#overlays). `test` computes it once for all its cases. The
difference is computed with the `git` on `PATH` in the directory `--workspace` names, which must be
the top of its checkout: every file under `tasks/` that differs from the commit,
committed since or not, and every untracked file there that the checkout's ignore rules do not
ignore. A deleted file is sent as `null`. Only the paths the server's overlay rule accepts are
sent, a task's `task.yaml`, `task.ts` or `task.md`, and only regular files, so a symbolic link is
left out. The rule also accepts a task's saved cases, `cases/<name>.json`, and no other file in a
`cases/` directory, but `check`, `run` and `test` leave them out before reading them: the server
ignores cases for a check or a run, and a case it refused, such as one that is no case, would
refuse every request that carried it, so not even a case that is not UTF-8 fails them. Only [`publish`](#publish-a-checkouts-changes) sends them. git runs with the checkout's own
configuration, without its file system monitor, without taking optional locks and without
replacement objects, which the server's git does not use either, so a commit reads as the server
reads it.

- A commit the checkout does not hold fails the command with
  `The checkout does not hold the server's commit <first 12 characters>: fetch it, then try again`,
  and nothing is sent.
- A submodule that differs from the commit, as a mount's, cannot be sent, and is a warning on
  stderr that names it. So is a `--workspace` that is not the top of a git checkout, and then no
  overlay is sent.
- A checkout that does not differ sends no overlay.
- A file to send that is not UTF-8, a saved case included for `publish`, fails the command with
  `The checkout's file "<path>" could not be read as UTF-8 text`, and nothing is sent, as the
  catalog would refuse it.
- `POST /runs` with an overlay waits up to 120 seconds for its answer, as `check` does, since the
  server loads the overlaid workspace before it admits the run.
- A server that reads a working tree names no commit, and no overlay is sent: the server's own
  directory is what runs, whatever directory the client is in.
- A server started without `--overlays` refuses an overlay, and the command fails with
  `The server answered 403 overlays_off: start it with --overlays to send a checkout's changes`.
- An overlay the server cannot load, such as a task file of the checkout that is not valid YAML,
  fails the command with the server's message quoted as JSON, which names the file at fault:
  `The server answered 400 invalid: "<commit>:tasks/echo/task.yaml: Invalid YAML ..."`. `test`
  prints it as the reason of each case. `check` reports such a file as a diagnostic instead.

Files outside `tasks/`, such as `mounts.yaml`, are not sent: the server reads
its own. A pull that lands between the question and the request applies
the difference to the newer commit.

## Publish a checkout's changes

```sh
quasit publish --message <text> [--server <url>] [--workspace <dir>] [--draft <name>]
```

The command turns the checkout's changes into a commit on the branch of a server started with
`--ref` and `--publish`, through a [draft](../server/README.md#drafts) that it
[publishes](../server/README.md#publish-a-draft). `--message` is the commit message and is required,
`--draft` names the draft and defaults to `checkout`, and `--server` and `--workspace` are those of
`check`. A draft name that breaks the server's rule, 1 to 63 characters of `a-z`, `0-9` and `-` not
starting with `-`, fails with that rule before anything is sent. So does a `--workspace` that is not the top of a git
checkout, where `check` warns and sends no overlay, with
`The workspace "<dir>" is not the top of a git checkout, so nothing can be published from it`. The steps run in order, and a
failure at any of them prints one line on stderr, exits with status 1 and sends nothing after it:

1. It asks [`GET /commit`](../server/README.md#http-api) which commit the server runs. A server
   that reads a working tree names none, and the command fails with
   `The server reads a working tree and names no commit, so there is nothing to publish to`.
2. It requires the checkout's `HEAD` to be that commit or to descend from it, since holding the
   commit is not enough: a checkout that fetched it without moving onto it differs from it by
   everything the commit changed, and publishing that difference would undo it. Otherwise it fails
   with
   `The checkout's HEAD does not descend from the server's commit <first 12 characters>: fetch it, rebase or merge the checkout onto it, then try again`.
   A draft carries only the text of task files and saved cases, so the command then fails when
   anything under `tasks/` differs from the commit in a way a draft cannot carry, where `check`
   leaves it out: a path the overlay rule does not accept, such as a README or a file in `cases/`
   that is no case file, also of a deleted task, a path that is no regular file in the checkout,
   such as a symbolic link, or a tracked file whose mode differs. The line names the paths, sorted, ten at most and how many more:
   `A draft cannot carry these changes under tasks/: "<path>", ... Such changes reach the server only as a commit in its repository that a pull deploys`.
   An untracked new file that is executable is sent as text and published as an ordinary file.
   It then computes the checkout's difference from that commit as [`check` does](#send-a-checkouts-changes),
   with the same warnings, its saved cases included: an edited, an added and a deleted case are
   published with the task files, and so are the cases of a task the checkout deletes. A checkout that does not differ fails with
   `The checkout does not differ from the server's commit <first 12 characters>, so there is nothing to publish`.
3. It replays every saved case the draft would publish under the difference's task files, as
   [`test`](#replay-the-cases) with no task named does, and prints the same lines on stdout. These
   are the cases of the commit with the difference over them, each beside a `task.yaml` and none
   inside the `cases/` of a task, where the server finds no task, read as
   the draft holds them, the difference's text or the commit's, with the manifest the draft holds
   too: a case file the checkout changes after the difference was computed is not read again, and
   an ignored one, which the draft does not carry, is not replayed. A committed file that is not
   UTF-8 fails its case with
   `The file "<path>" of the commit <first 12 characters> could not be read as UTF-8 text`. A case
   that fails stops the command with `A saved case failed, so nothing was published`, before the
   draft is read or written. A workspace with no case prints `No case was found under tasks/`, as `test` does,
   and goes on.
4. It reads the draft's version with [`GET /drafts/<name>`](../server/README.md#drafts), or takes
   `0` when there is none.
5. It replaces the draft in one conditional write, `PUT /drafts/<name>` with that version, the
   difference and the commit of step 1 as `base`, so an older draft of the name, on whatever
   commit, gives way to one on the commit the difference was computed against. When the server
   deployed another commit since step 1, the difference would undo what the newer commit changed,
   and the server refuses the write, `409` `stale`, with nothing written; the command fails with
   `The server moved from <first 12 characters> while the changes were sent, so nothing was published: fetch its commit, move the checkout onto it, then try again`.
   The checkout must also move onto the fetched commit before the next try, which step 2 checks.
   Another writer's write between steps 4 and 5 is `409` `conflict` and keeps their draft, for as
   long as the server keeps its store: a server run with `--memory` that restarts in between
   forgets its drafts and gives versions anew, so the version of step 4 can then name another
   writer's draft.
6. It publishes the draft with the version of step 5, the message and the commit of step 1 as
   `base`, and waits up to 300 seconds, since a publish waits its turn behind pulls and other
   publishes and then checks the whole workspace. The server refuses a publish whose `base` is not
   the commit it runs as `409` `stale`, so a publish always lands directly on the commit of step 1,
   never forwarded onto a newer one: the new commit is that commit with the checkout's changes,
   which is what fetching it and moving the checkout onto it relies on.

A publish that goes through prints the answer, `{ "commit", "previous", "draft" }`, as indented
JSON with the escaping `list` uses, and on stderr
`The server's repository now holds <first 12 characters>: fetch it and move the checkout onto it before its next check, run, test or publish`,
and exits with status 0. A refused publish leaves the draft on the server, on the commit of step 1,
and the next `publish` replaces it; a refused write changes no draft. Each prints one line on
stderr and exits with status 1:

| Line                                                                                                                                                                      | When                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `The server answered 422 rejected: the checkout's changes do not pass the server's check`                                                                                 | The check refused the draft; its answer is printed on stdout as `check` prints one, without `commit` |
| `The server answered 422 rejected: "<message>"`, or `400 invalid`                                                                                                         | The commit or the gate refused the draft, or the message, with the server's message quoted as JSON   |
| `The server answered 409 behind: commits reached the branch that no pull has deployed, so pull on the server first`                                                       | The branch is ahead of the deployed commit                                                           |
| `The server answered 409 stale: the server deployed another commit after the draft was written, so fetch it, move the checkout onto it, then try again`                   | A pull or a publish landed between steps 5 and 6, so the server no longer runs the commit of step 1  |
| `The server answered 409 stale: these files changed in the commit the server deployed meanwhile: "<path>", "<path>"; fetch it, move the checkout onto it, then try again` | The same, from a server that compared the draft's files with a newer one; each path quoted as JSON   |
| `The server answered 409 conflict: another writer changed the draft meanwhile, so try again`                                                                              | Another writer wrote the draft between steps 4 and 5, or between steps 5 and 6                       |
| `The server answered 404 not_found: another writer removed the draft meanwhile, so try again`                                                                             | Another writer deleted the draft before step 6                                                       |
| `The server answered 403 publish_off: start it with --publish to publish a checkout's changes`                                                                            | The server was started without `--publish`                                                           |
| `The server answered 413 limit: the changes are more than the server reads, or it already keeps 64 drafts, so delete a draft it no longer needs or send less`             | The draft is over the server's ceiling, or the server keeps 64 drafts                                |
| `The server answered 413 limit: the message is more than the server reads, or the server's check of the changes ran out of memory, which its log shows as check stopped`  | The publish's message is over the server's ceiling, or its check ran out of memory                   |
| `The server answered 503 closed: the server is shutting down, so try again once it runs`                                                                                  | Shutdown has begun                                                                                   |
| `The server answered 503 unavailable: the server could not read or write its store or its branch, so read its log, then try again`                                        | The server's store or repository failed                                                              |
| `No complete answer came from <origin>: the publish may still go through, so ask GET /commit before trying again`                                                         | No whole answer to step 6 arrived within 300 seconds                                                 |

The cases replay under an overlay, so a workspace with a case needs a server started with
`--overlays` too; without it each case fails step 3 with the `403 overlays_off` line, as `test`
fails for it.

After a publish the checkout does not hold the new commit; the server's repository does. Fetch it
from there and move the checkout onto it before the next `check`, `run`, `test` or `publish`:
`check`, `run` and `test` otherwise fail with the `The checkout does not hold the server's commit`
line, and `publish` with the line of step 2. When the checkout's only changes were the published
ones, `git fetch <the server's repository> <branch> && git reset FETCH_HEAD` does both and leaves
the checkout clean: the branch then points at the new commit, and the files are already what it
holds. A checkout with other changes, or with commits of its own since the server's commit, rebases
or merges onto it instead, since `git reset` would leave those commits behind. Nothing pushes the
server's commits anywhere.

## Call it from code

`listContracts(server, timeoutMs?)` resolves with the listing, or rejects with a `ClientError` whose
message is one of the lines above; `timeoutMs` is the deadline for the whole answer and defaults
to 30,000. `listCommand(args, output?)` is the command: it takes the arguments after
`list`, writes to `output.log` and `output.error`, which default to `console`, and resolves with the
exit status. `checkWorkspace(server, timeoutMs?)` and `checkCommand(args, output?)` are the same for
`check`, with a deadline of 120,000 by default, and `typesMarker` is the generated files' first line. `runCommand(args, output?)` is `run`. `startRun(server, body)`
resolves with the ID of the run that `POST /runs` started with `body`, `readRun(server, runId)` with
the answer of `GET /runs/<runId>`, and `waitForRun(server, runId)` with that answer once the run has
ended, reading as `run` does. `parseCase(text)` returns `{ case }` or `{ fault }` with the
reason, and `caseText(case)` is the text a case is saved as. `testCommand(args, output?)` is `test`.
`settingsCommand(args, output?)` is `settings` and `publishCommand(args, output?)` is `publish`. `readSettings(server, timeoutMs?)` resolves with the
`version` and `settings` of `GET /settings`, and `applySettings(server, settings, timeoutMs?)` writes
`settings` over that version and resolves with the new `version` and the `problems`.
