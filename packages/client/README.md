# @quasit/client

The command-line client of the server's [HTTP API](../server/README.md#http-api). Every authoring
operation is an operation of the server, so the client holds no logic of its own: a command sends
one request and prints the answer. The `quasit` executable of [`@quasit/server`](../server/README.md)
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

## Call it from code

`listContracts(server, timeoutMs?)` resolves with the listing, or rejects with a `ClientError` whose
message is one of the lines above; `timeoutMs` is the deadline for the whole answer and defaults
to 30,000. `listCommand(args, output?)` is the command: it takes the arguments after
`list`, writes to `output.log` and `output.error`, which default to `console`, and resolves with the
exit status.
