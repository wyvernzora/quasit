# @quasit/catalog

`@quasit/catalog/case` holds the form of a test case of a task as one JSON file, `<name>.json`. It imports no `node:`
module and no other package, so a browser can load it. The server keeps its [cases](../server/README.md#saved-tasks-and-cases)
in another form and does not use this package.

- `caseName` is the rule for a name: lowercase ASCII letters, digits, `-` and `_`, starting with
  a letter or a digit.
- `parseCase(text)` resolves to `{ case }` when the text is one JSON object with only `name`,
  `input`, `live`, `answers` and `expect`, and to `{ fault }`,
  a sentence such as `Unknown member "inputs"`, otherwise. A case nests at most 128 levels below
  its root, so that no walk of it exhausts the stack, well clear of the 64 levels below its own
  root that the TypeScript driver bounds each value to; a deeper one is
  `Expected at most 128 nested levels`. `finite(value, depth?)` is its check that a JSON value
  holds only finite numbers, since `JSON.parse` reads `1e400` as `Infinity`, and nothing more
  than `depth` levels below it; it walks without recursion, so no nesting exhausts the stack.
- `caseText(case)` is the text a case is written as: indented JSON with a final newline, its
  members in the order above and an empty `live` or `answers` left out.

It also has how a case is made of a run and how one is replayed:

- `recordedCase(ended, warn)` is `{ case }`, the case that replays a run that succeeded, or `{ fault }`, a sentence, when the
  trace does not hold the inputs and outputs a case needs. `warn` is called with a sentence for each
  call the case cannot answer as the run did. The caller checks the case by `parseCase`.
- `replayBody(task, case)` is the body of a request that replays the case: its input and its
  answers, and nothing live, whatever its `live` names.
- `caseVerdict(case, ended)` is `{ status: "passed" }` when the run that ended succeeded and, when
  the case has `expect`, its root output equals that. Otherwise it is
  `{ status: "failed", got }`, where `got` is the `output` the run gave, or the `error` code it
  failed with and the `target` of the first call that failed.
- `canonical(value)` is a JSON value's text by which two are compared, as the engine compares a
  recorded call's input: the order of keys does not count.
