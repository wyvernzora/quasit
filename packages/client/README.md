# @quasit/client

The command-line client of the server's [HTTP API](../server/README.md#http-api). Every authoring
operation is an operation of the server, so the client holds no logic of its own: a command sends
one request and prints the answer, and `check` also writes the answer's generated types. The `quasit` executable of [`@quasit/server`](../server/README.md)
runs the client's commands, and the package depends on nothing but Node.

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
is printed only when it has the shape of a listing, down to each field of each tool, so a field
the command does not know, such as a `schemaTier` other than `"foreign"`, fails it.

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
quasit check [--server <url>] [--types <dir>]
```

The command asks a running server for [`POST /check`](../server/README.md#http-api), which checks
every binding of every task and type-checks every TypeScript task without running anything, and
prints the answer's JSON without its `types` as `list` prints a listing, with the same escaping of
terminal controls. It exits with status 0 when the answer is `ok`, and with 1 when it holds
diagnostics. It shares the URL rule, the refusal of a redirect and the failure lines of `list`;
its deadline for the whole answer is 120 seconds, since a check may wait in line behind another
and then work for a minute. A `200` that does not have the shape of a check fails with
`The server's answer is not a check`.

`--types <dir>` names the root of a checkout of the workspace, and the command writes each
generated declaration the answer holds there before it prints. The paths come from the server, so
each is checked before anything is written, and one that fails stops the command with
`The server named "<path>", ...` and the reason, with nothing written. A path must be `tasks/` or
`workflows/`, then one or more directory names as the catalog accepts them, then `types.d.ts`; its
directory must already exist, lie inside `<dir>` once every symbolic link is resolved, and hold a
`task.ts`. No directory is created. Each file is written beside its final name and renamed over
it, so a reader never sees half of one. A `types.d.ts` under `tasks/` or `workflows/` that the
answer no longer holds is removed when its first line is the marker the server writes,
`// Generated by quasit check from task.yaml. Do not edit: it is rewritten.`, and left alone
otherwise. The search for such files starts at `tasks/` and `workflows/` only where each resolves
inside `<dir>`, and follows no symbolic link below them, so nothing outside `<dir>` is removed. When the answer holds no types and is not `ok`, as when the workspace does not load,
nothing is removed, so a broken checkout keeps its generated files until it loads again.

## Call it from code

`listContracts(server, timeoutMs?)` resolves with the listing, or rejects with a `ClientError` whose
message is one of the lines above; `timeoutMs` is the deadline for the whole answer and defaults
to 30,000. `listCommand(args, output?)` is the command: it takes the arguments after
`list`, writes to `output.log` and `output.error`, which default to `console`, and resolves with the
exit status. `checkWorkspace(server, timeoutMs?)` and `checkCommand(args, output?)` are the same for
`check`, with a deadline of 120,000 by default, and `typesMarker` is the generated files' first line.
