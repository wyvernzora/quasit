# @quasit/catalog

`@quasit/catalog/case` holds the form of a test case of a task as one JSON file, `<name>.json`. It imports no `node:`
module and no other package, so a browser can load it. The server keeps its [cases](../server/README.md#saved-tasks-and-cases)
in another form and does not use this package.

- `isCaseFile(file)` tells whether a file is named as a case: `.json` after lowercase ASCII letters,
  digits, `-` and `_`, the first of them a letter or a digit.
- `parseCase(text)` returns `{ case }` when the text is one JSON object with only `name`,
  `input`, `live`, `answers` and `expect`, and to `{ fault }`,
  a sentence such as `Unknown member "inputs"`, otherwise. A case nests at most 128 levels below
  its root, so that no walk of it exhausts the stack, well clear of the 64 levels below its own
  root that the TypeScript driver bounds each value to; a deeper one is
  `Expected at most 128 nested levels`. It also refuses a number that
  `JSON.parse` reads as `Infinity`, such as `1e400`.
- `replayBody(task, case)` is the body of a request that replays the case: its input and its
  answers, and nothing live, whatever its `live` names.
- `caseVerdict(case, ended)` is `{ status: "passed" }` when the run that ended succeeded and, when
  the case has `expect`, its root output equals that. Otherwise it is
  `{ status: "failed", got }`, where `got` is the `output` the run gave, or the `error` code it
  failed with and the `target` of the first call that failed.
