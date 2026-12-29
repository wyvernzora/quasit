# @quasit/catalog

`filesystemCatalog(formats, workspace = process.cwd())` returns a
[`TaskCatalog`](../core/src/task/catalog.ts) for `<workspace>/tasks/`. Inject it into a host and take one snapshot per run. The catalog never imports or executes a task.

`formats` maps each driver name a manifest may use to that driver's
[`TaskFormat`](../core/src/task/manifest.ts): its implementation file, its extra manifest keys and how
the file becomes an artifact. The catalog names no driver itself. `@quasit/driver-typescript` exports
`typescriptTask` and `@quasit/driver-inference` exports `inferenceTask`.

```ts
import { filesystemCatalog } from '@quasit/catalog';
import { inferenceTask } from '@quasit/driver-inference';
import { typescriptTask } from '@quasit/driver-typescript';

const catalog = filesystemCatalog({ typescript: typescriptTask, inference: inferenceTask });
const { tasks } = await catalog.snapshot();
const route = tasks.get('support/route-ticket');
```

A snapshot names no commit, because the catalog reads a working tree.

`gitCatalog(formats, repository, commit)` reads the same layout from `tasks/`
at one commit of a [git repository](#git-repositories) instead, and resolves to a `TaskCatalog` whose every
snapshot holds those tasks and the commit's full object name. It loads the whole tree once,
eagerly: a commit never changes, so there is nothing to refresh. A load that fails rejects.

```ts
import { gitCatalog, gitRepository } from '@quasit/catalog';

const repository = await gitRepository('/srv/workspace');
const catalog = await gitCatalog(formats, repository, 'main');
const { tasks, commit } = await catalog.snapshot();
```

The same files give the same tasks and revisions from a working tree and from a commit. At a
commit the blob bytes are what is hashed, so a checkout that git converts, through line-ending
or filter attributes, can give a different revision from its commit, and a mount through
submodules can load from one and fail from the other, as [Mounts](#mounts) says. Every snapshot
of either also lists, as `mounts`, the namespaces that [`mounts.yaml`](#mounts) mounted.

## Layout

Each leaf directory holds `task.yaml` and exactly one implementation. A namespace can also
contain its own task. Use regular UTF-8 files and directories throughout the tree. Symlinks
are rejected, including a symlink at `tasks/`.

```text
tasks/
  support/
    route-ticket/
      task.yaml
      task.ts
    classify-message/
      task.yaml
      task.md
```

The catalog reads a workspace's own tasks from `tasks/` alone, and no other directory unless
`mounts.yaml` mounts it. What starts a task is the host's, not the manifest's.

A task's name is its directory relative to `tasks/`, with slash separators; `tasks/` is not part
of it.
Each segment of a name, directory or binding target starts with an ASCII letter, digit,
underscore or hyphen and may also contain dots after that. A target is matched against
names and never read as a path.

A task keeps its saved test cases in a directory named `cases` beside its files. The walk skips a
`cases` directory directly inside a directory that holds task files, in a working tree and in a
commit alike: nothing in it is loaded or validated, even a file named `task.yaml`, and it takes no
part in the task's revision. A symbolic link named `cases` there still fails the load, as any link
does, and a `cases` directory anywhere else, such as a namespace, is walked like any other.

### Case files

A case is a test run of a task, kept as `cases/<name>.json` in the task's directory, which the
[client](../client/README.md#cases) replays and compares. The catalog holds the rule for one, so
that every package that reads or writes a case judges it alike, and never loads a case itself:

- `caseName` is the rule for a name: lowercase ASCII letters, digits, `-` and `_`, starting with
  a letter or a digit, so a case cannot lie outside its `cases/` directory.
- `parseCase(text)` resolves to `{ case }` when the text is one JSON object with only `name`,
  `input`, `live`, `answers` and `expect`, of the shapes the client's README gives, and to `{ fault }`,
  a sentence such as `Unknown member "inputs"`, otherwise. A case nests at most 128 levels below
  its root, so that no walk of it exhausts the stack, well clear of the 64 levels below its own
  root that the TypeScript driver bounds each value to; a deeper one is
  `Expected at most 128 nested levels`. `finite(value, depth?)` is its check that a JSON value
  holds only finite numbers, since `JSON.parse` reads `1e400` as `Infinity`, and nothing more
  than `depth` levels below it; it walks without recursion, so no nesting exhausts the stack.
- `caseText(case)` is the text a case is written as: indented JSON with a final newline, its
  members in the order above and an empty `live` or `answers` left out.

`@quasit/catalog/case` exports the rule by itself: it imports no `node:` module and no other
package, so a browser can load it, which the package's main entry point does not allow. It also
exports how a case is made of a run and how one is replayed, so that every client does both alike:

- `recordedCase(ended, warn)` is `{ case }`, the case that replays a run that succeeded, as the
  client's README [describes](../client/README.md#save-a-case), or `{ fault }`, a sentence, when the
  trace does not hold the inputs and outputs a case needs. `warn` is called with a sentence for each
  call the case cannot answer as the run did. The caller checks the case by `parseCase`.
- `replayBody(task, case)` is the body of `POST /runs` that replays the case: its input and its
  answers, and nothing live, whatever its `live` names.
- `caseVerdict(case, ended)` is `{ status: "passed" }` when the run that ended succeeded and, when
  the case has `expect`, its root output equals that. Otherwise it is
  `{ status: "failed", got }`, where `got` is the `output` the run gave, or the `error` code it
  failed with and the `target` of the first call that failed.
- `canonical(value)` is a JSON value's text by which two are compared, as the engine compares a
  recorded call's input: the order of keys does not count.

## Mounts

A service can keep a directory of tasks, laid out exactly like `tasks/`, in its own repository. An
optional `mounts.yaml` at the workspace root mounts such a directory under a namespace. It is read
from the same place as `tasks/`: the working tree for `filesystemCatalog`, the commit for
`gitCatalog`.

```yaml
tickets:
  path: vendor/tickets-service/integrations/quasit/tasks
  grants:
    - tickets-api/*
    - kv/get
```

- Each key is a namespace. It follows the rules for a directory name under `tasks/`, so it is
  one segment, and it may not be the name of a directory at the top of `tasks/`, which would let a mounted task take a workspace task's name.
- `path` is required: a path from the workspace root with `/` separators, each component of which
  follows the same rules, so none is empty, `.` or `..` and the path cannot start with `/`. It
  names a directory laid out like `tasks/`. It may not be `tasks` or lie under it, and no mount's
  path may equal or lie under another's, since a task read twice would
  also be named outside its namespace.
- `grants` is optional: a list of tool names, each either exact or `<prefix>/*`, which covers every
  name that starts with `<prefix>/`.

Use a single YAML mapping, as for a manifest. An unknown key, a value of the wrong type and a
`path` refused above fail the snapshot with an error that names `mounts.yaml` and the field, an
unknown key by the object that holds it;
a duplicate namespace fails as a duplicate key. Without the file there are no mounts.

A task at `<path>/<relative>` of the mount `<namespace>` is named `<namespace>/<relative>`, and
everything the walk enforces under `tasks/` applies inside a mount, including the refusal of task
files directly in `<path>`. Mounted tasks join the workspace's own tasks in one snapshot. A workspace task may bind a mounted task like any other.

In a working tree, `path` is a plain directory under the workspace root, a checked-out submodule
included; a symbolic link or a noncanonical component anywhere on it fails the snapshot. In a
commit, `path` is walked in the commit's tree, and a symbolic link on it fails the load:

- If every component is a directory, the mount is read like `tasks/`.
- If one component is a submodule entry, the rest of the path is read inside that submodule at
  exactly the commit the entry records, from the submodule's own object store; an empty rest
  mounts the submodule's whole tree. A second submodule entry on the way fails the load, and so
  does one below the mounted directory, unless it is a task's skipped `cases/` or below one.

So the two sources do not refuse the same mounts. In a working tree a checked-out submodule is a
plain directory, so a `path` may pass through any number of them and a mount may hold one, while
from a commit either fails the load, a skipped `cases/` apart.

The store is found without `.gitmodules` and without any working tree. For a submodule at `<sub>`
of a repository whose git directory is `<gitdir>`, the candidates are `<gitdir>/modules/<sub>`
and then each `<gitdir>/worktrees/<name>/modules/<sub>` in name order, the layout of a sidecar
that checks out one linked worktree per commit. The first that holds the recorded object as a
commit is read. If none does, or the entry records a tag, the load fails with `No store of the
submodule at <sub> holds its commit <first 12 characters>: the submodule must be cloned with its
name equal to its path`, since git names a submodule's store by its name, which defaults to its
path. The catalog never fetches and never reads a URL, and every call on a store is hardened like
every other.

### Confinement

A mount brings someone else's code into the workspace, so the load confines every mounted task
and refuses the whole snapshot if one reaches further. Nothing is checked later, and the engine
treats a mounted task like any other.

Each tool's `target` starts with `<namespace>/` or is covered by one of the mount's `grants`;
otherwise the load fails naming the file, the alias and the target. `tickets-api/*` covers
`tickets-api/get` but neither `tickets-api` nor `tickets-api-admin/get`.

Tasks under `tasks/` are not confined and may bind mounted tasks. A grant of a key-value tool such
as `kv/get` lets the bundle use any key-value namespace, because the namespace is pinned by the
bundle's own manifest through `with`.

## Task formats

| Field              | Meaning                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| `file`             | The implementation file beside `task.yaml`, such as `task.ts`                                    |
| `keys`             | Optional. The manifest keys the format adds to the common ones                                   |
| `prepare(options)` | Receives those keys before the file is read and returns a function from its text to the artifact |

A directory that holds the files of two formats fails. An error from `prepare` or from the
function it returns fails the snapshot. Each driver documents its own format:
[TypeScript](../driver-typescript/README.md#task-format) and
[inference](../driver-inference/README.md#task-format).

## Manifest

For example, put the following in `support/route-ticket/task.yaml` under `tasks/`, for a
workflow to start it with the items it claims.

```yaml
description: Choose a queue for each claimed ticket
driver: typescript
input:
  type: object
  properties:
    items:
      type: array
      items:
        type: object
        properties:
          message: { type: string }
        required: [message]
  required: [items]
  additionalProperties: false
output:
  type: object
  properties:
    queues: { type: array, items: { type: string } }
  required: [queues]
  additionalProperties: false
tools:
  - alias: classify
    target: support/classify-message
limits:
  timeoutMs: 10000
  maxToolCalls: 10
```

Use a single YAML mapping with JSON-compatible values, unique keys and no aliases. Every
manifest requires a `driver` registered in `formats`, a `description` and explicit object-root
`input` and `output` schemas from the [core subset](../core/src/schema/compile.ts). Unknown
settings fail validation, including a key that only another format adds. An unknown key is
reported as `Unknown field in <path>`, the path of the object that holds it, never by the key
itself, which could be anything.

- Optional `tools` entries request a target by name. Each alias must be unique, with 1–64
  ASCII letters, digits, underscores or hyphens. `submit_response` is reserved. Add a
  `revision` string to pin a target or an `expected` mapping with both `input` and `output`
  schemas. An optional `with` mapping pins part of the target's input for every call through
  the alias, such as `with: { namespace: notes }`, and the caller sees the input without those
  properties. An empty mapping is the same as none and the manifest leaves it out. The catalog
  checks only that `with` is a mapping. The engine checks the values against the target when a
  run binds it. The host resolves targets and decides which requests to grant.
- Optional `limits` accepts nonnegative safe integers for `timeoutMs`, `maxDepth`,
  `maxConcurrency`, `maxToolCalls`, `maxModelRequests`, `maxTokens` and `maxBytes`.

A host checks the task names and triggers it keeps outside a manifest by the catalog's rules:
`taskName(value, path)` returns a valid task name or throws, and `trigger(value, path)` returns one
trigger or throws. A trigger names a `source`, like a tool target, and takes no other key than
`every`, `with` and `overlap`. `every` is optional and, when present, a whole number of seconds
from 1 to 2147483; the trigger leaves it out when it is absent. `with` is an optional mapping of
settings, default `{}`, and `overlap` an optional boolean, default `false`. The trigger carries both
defaults. The catalog checks only the shape and does not know which sources the host provides
itself. Each error names `path` and quotes no value and no key the format does not define.

## Revisions

Each snapshot of `filesystemCatalog` scans the workspace afresh. File and validation errors
reject the snapshot with `QuasitError` and `codes.invalid`. The SHA-256 revision covers both file contents, the
resolved manifest and the prepared artifact. Later edits leave previously returned revisions
frozen. Use a stable, reviewed checkout during loading. A scan reads individual files and
does not provide an atomic filesystem transaction across edits.

## Overlays

An overlay is a set of task files, sent with a request, that replace, add to or delete from a
workspace for one load, so a server can check and try changed files before they are deployed. It
arrives over an API, so `parseOverlay(value, formats, limits?)` validates it completely before
anything is loaded and resolves to an `Overlay`, the only value a load accepts. Its JSON is one
object mapping a path from the workspace root to the file's text, or to `null` to delete the file:

```json
{ "tasks/triage/classify/task.yaml": "description: ...\n", "tasks/triage/review/task.ts": null }
```

- A path has `/` separators and is `tasks`, then one or more directory names that
  follow the rules for a name, then either a task file, `task.yaml` or the implementation file of
  one of `formats`, or a [case file](#case-files): `cases/<name>.json`, where the name is
  lowercase ASCII letters, digits, `-` and `_`, starting with a letter or a digit, as
  `caseName` says. Nothing else is addressable: not `mounts.yaml`, `connections.yaml` or
  any other file, and not a path with a leading `/`, an empty, `.` or `..` segment, a backslash or
  a NUL. A directory named `cases` may stand only directly before a case file's name, so a task
  inside a namespace named `cases` is out of reach, and any other path through a `cases/`
  directory, such as `tasks/x/cases/notes.txt`, `tasks/x/cases/sub/one.json`,
  `tasks/x/cases/One.json` or `tasks/cases/one.json`, is refused with
  `A path in a cases/ directory must be tasks/<task directory>/cases/<name>.json, …`.
- A path holds at most 32 directory names below `tasks/` and at most 1,024 UTF-8 bytes, as
  `overlayPaths.maxDirectories` and `overlayPaths.maxBytes` say. Both are fixed, since a load
  walks each directory on a path one call deeper. The `cases` of a case file's path is not
  counted, since the walk skips it, so every task within the limit can hold cases.
- `overlayPath(path, formats)` says whether a path passes these rules, for a caller that lists
  the files an overlay may replace.
- No path may be a directory of another, as `tasks/x/task.yaml` is of
  `tasks/x/task.yaml/y/task.yaml`: the refusal names both, the first such pair in path order.
- A text follows the rule for a file read from disk, nonempty after trimming and free of NUL, and
  must be well-formed Unicode, without a lone surrogate. A deletion is exactly `null`.
- A case file's text must also be a case, by `parseCase`: otherwise it is refused as
  `Not a case: <fault>`, such as `Not a case: Unknown member "inputs"`. It counts toward
  `maxBytes` as any text does, and the limit is checked before its JSON is read.
- An empty object changes nothing. Anything but a plain object is refused, and so is any value
  other than text or `null`.
- `limits` holds `maxEntries`, the most paths, and `maxBytes`, the most UTF-8 bytes of all texts
  together. Either defaults to `overlayLimits`: 512 paths, room for a draft of 256 tasks, and
  4 MiB, far more than any task's two files need and small enough to keep a request in memory.

A refusal is a `QuasitError` with `codes.invalid`. One that concerns an entry names its path, as
`Overlay "<path>": <problem>`; one that concerns the whole value reads `Overlay: <problem>`.

`overlayDigest(overlay)` is the SHA-256, in hex, of the overlay's entries in path order, for a
caller that records which overlay a load used. The same entries in any order give the same
digest; a different text, path or deletion gives a different one.

Both catalogs load their workspace under an overlay with `overlaid(overlay)`, which resolves to an
`OverlaidSnapshot`: a snapshot, `mounts` included, that also holds `files`, the files each task was
loaded from by its name, as [`taskSources`](#reading-a-commit) gives them for a commit, and
`directories`, the directory of each task by its name as a path from the workspace root, such as
`tasks/support/triage` or, for a mounted task, a path under its mount's `path`. The working-tree catalog reads the tree as it is at that moment; the commit
catalog reads the commit it loaded, not where its ref points now, and its snapshot names that
commit. Each call loads afresh and keeps nothing, and `snapshot()` never sees an overlay, even
one in flight. `overlaidCommit(formats, repository, commit, { overlay })` is the commit catalog's
`overlaid` without the catalog, so an overlay can be loaded over a commit whose own files do not
load, which `gitCatalog` rejects.

`overlaid(overlay, { cases: true })`, and `overlaidCommit` given the same as `options`, also read
the case files, for a caller that lists them beside the task files: the snapshot then holds
`cases`, the text of each case file of the workspace's own tasks by its path from the workspace
root, sorted, as the overlay leaves them, a case it writes included and one it deletes left out.
Without the option a load reads no case and the snapshot has no `cases`. A case file is listed
exactly when an overlay may name its path: a regular file named `<name>.json` by `caseName`,
directly in the `cases/` of a task the load found under `tasks/`, not of a mounted task, a
namespace or a task in a namespace named `cases`. It is read as text and never checked, so a file
that is not a case is listed as it is, while one whose bytes are no text an overlay could hold,
such as an empty file or one that is not UTF-8, is left out; an overlay may still replace or
delete it. A symbolic link is left out too, and nothing it points at is read.

`overlaid(overlay, { unloaded: true })`, and `overlaidCommit` given the same as `options`, load every
task that does load, for a caller that lists them while one is broken: the snapshot then holds
`unloaded`, each directory under `tasks/` whose own task does not load, as `{ path, message }` sorted
by `path`, the directory from the workspace root, with the message any other load would reject with
at that directory. Such a failure is what is wrong with one task: a file missing or unreadable, a
manifest that does not parse or names an unknown driver, two
implementations, or an implementation its driver refuses. Everything else still rejects: `tasks/` or
`mounts.yaml` unreadable, a symbolic link or a directory name the walk refuses, a task of a mount
that does not load, an overlay the catalog refuses, a case beside no task, or
a git command that fails. A case the overlay writes beside the broken task of an unloaded directory
is accepted. Without the option the first such directory
rejects the load, and the snapshot has no `unloaded`.

```ts
const overlay = parseOverlay(await request.json(), formats);
const { tasks, files } = await catalog.overlaid(overlay);
```

The result is what an ordinary load of a workspace holding the changed files gives, refusals
included, with each error naming the file as the base reader names it:

- A text replaces a file or adds one, with any directories on the way, so it can add a task,
  or a namespace. A task is named, validated and hashed as any
  other, so the same files give the same revision from an overlay, a working tree or a commit.
- Deleting a file that does not exist changes nothing, even in a directory that holds nothing
  to load, which still fails the load. Deleting one of a task's two files leaves the broken task
  the same directory would.
- A directory of the workspace is gone under an overlay, as a commit holding the changes would no
  longer hold it, if and only if all of these hold: the overlay writes no file at or below it; it
  deletes every task file the directory holds; a namespace, one that holds no task file, holds
  nothing but directories, since a README keeps a namespace as it would in a commit, while a
  task's other files, such as a README, and its `cases/` go with the task; every other directory
  in it is gone by the same rule; something was removed, a task file of its own or a directory in
  it; and nothing in it that the walk would check is a symbolic link. So deleting both files of a
  task removes it with its leftovers, and a namespace left with nothing at all goes too. A task
  below a deleted task stays, and the directory becomes its namespace, without the `cases/` of
  the task it held. Each directory of the workspace is still listed at most once per load, apart
  from a commit's tree, which is read once more when the load's case files are asked for.
- Only regular files change. A symbolic link stays where it is, on the way to an overlay's file,
  at its name or in a deleted task's directory, and fails the load as it would without the
  overlay. A file where the overlay needs a directory fails the load with
  `Expected a directory: <path>`.
- `mounts.yaml` and the mounts are read from the workspace alone. A path whose first directory
  is a namespace that `mounts.yaml` mounts fails the load with
  `<path>: An overlay cannot change the mounted namespace <namespace>`, and the mounted tasks load
  from their mount as before.
- `tasks/` stays required: an overlay cannot add it to a workspace that has none. It also stays a
  root when an overlay deletes its last task, so such a load gives no tasks from `tasks/`, where
  a commit without `tasks/` would be refused.
- Paths are case-sensitive in both readers, as in a commit, also on a file system that ignores
  case: `tasks/X/task.yaml` over an existing `tasks/x` writes to another directory, `X`.
- Case files are inert: the walk skips a task's `cases/`, so the load never reads an overlay's
  case files and gives exactly what it gives without them. A case file the overlay writes must
  lie in the `cases/` of a task the workspace has under the overlay, one of its own and not a
  mounted one; otherwise the load fails with
  `<path>: A case must lie beside a task's files, and <directory>/ holds no task under the overlay`,
  naming the file as the base reader names it, since the walk would take its `cases/` for a
  namespace, where a file is ignored, or for a task without a manifest. That covers a directory that does not exist, a namespace and
  a task whose files the same overlay deletes. A case file the overlay deletes is a file of the
  workspace, and a case exactly when it lies in the `cases/` of a task the workspace has without
  the overlay, so a task can be deleted with its cases; otherwise the load fails with
  `<path>: A case must lie beside a task's files, and <directory>/ holds no task without the overlay`.
  A path that only looks like a case, such as a `.json` file of a task in a directory named
  `cases`, cannot be deleted, even when the overlay writes a task in the directory above.
- Nothing is written anywhere: the working tree, the repository and its refs stay as they were.

## Reading a commit

`gitCatalog` reads `tasks/` with one `ls-tree` and its task files with one `cat-file --batch`
per load. The working tree and the index are never
read, so a bare repository works. The rules match a working tree's, with errors naming each file
as `<first 12 characters of the commit>:tasks/<path>`:

- A symbolic link anywhere under `tasks/`, `tasks` itself included, fails the load, except inside a task's skipped `cases/`, where nothing is checked. A link named `cases`
  itself still fails.
- A submodule entry under `tasks/` fails the load, unless it is a task's skipped `cases/`
  itself, which a working tree shows as a directory, or lies inside one.
- A task file must be a regular blob, executable or not; its text must be strict UTF-8,
  nonempty after trimming and free of NUL.
- Directory names follow the same rules as on disk.
- A commit without `tasks/` fails, as a workspace without one does.

A load also asks `ls-tree` whether the commit holds `mounts.yaml` and, when it does, reads it with
one more `cat-file --batch`. A mount whose path is all directories costs one more `ls-tree` and
`cat-file --batch`. A mount through a submodule, such as the example's path with a submodule at
`vendor/tickets-service`, runs `ls-tree` on the full path, a second `ls-tree` for the submodule
entry, then, for each store it tries, one `rev-parse` that reads the store's object format and one
that looks for the commit, and finally `ls-tree` and `cat-file --batch` in the store. A path that
ends at the submodule entry needs no second `ls-tree`.

`taskSources(formats, repository, commit)` returns the files that define every task at a commit,
for a reader that must show the code a run executed after the deployed commit has moved on: a map
from each task's name to `[{ name, text }, ...]`, its `task.yaml` first and then its one
implementation file, each named as in the task's directory and holding exactly the text the load
read. It loads the whole commit as `gitCatalog` does, with the same calls, mounts and a mount
through a submodule entry included, so a task is found by its name exactly as a snapshot would
find it. Each call loads the commit again; a caller that reads many tasks of one commit keeps the
map. A commit the repository does not hold, and one whose tasks do not load, reject as
`gitCatalog` rejects; to tell a lost commit from a failure, ask [`holds`](#git-repositories) first.

## Git repositories

`gitRepository(path)` opens a repository. It reads, and writes only through `commit` and
`advance`, as [writing a commit](#writing-a-commit) and [moving a branch](#moving-a-branch)
describe. If `<path>/.git` is a directory, that
is the git directory; otherwise `<path>` must itself hold `HEAD` and `objects`, as a bare
repository does. A `.git` file, as in a linked worktree or a submodule checkout, is refused:
give the repository's root. The working tree is never read.

| Member                             | Answer                                                                             |
| ---------------------------------- | ---------------------------------------------------------------------------------- |
| `directory`                        | The git directory every call reads                                                 |
| `resolve(name)`                    | The full lowercase object name of the commit a ref or object name names            |
| `branch(name)`                     | The full ref name of the local branch a name names, or `undefined`                 |
| `holds(commit)`                    | Whether the object store holds that commit                                         |
| `isAncestor(ancestor, descendant)` | Whether the first commit is reachable from the second                              |
| `shallow()`                        | Whether the repository is shallow                                                  |
| `tree(commit, path)`               | Entries at and below `path` and the trees on the way to it, with modes and objects |
| `read(commit, paths)`              | The contents of those blobs, read by one `cat-file --batch`                        |
| `differing(from, to, paths)`       | Those of `paths` whose file differs between the two commits, sorted                |
| `commits(from, count, path?)`      | Up to `count` commits from `from` along first parents, newest first                |
| `commit(request)`                  | The full object name of a new commit of an overlay over a parent, moving no ref    |
| `advance(ref, from, to)`           | Whether the branch moved from `from` to `to`, as it does only if it was at `from`  |

A name that is not a commit, such as a blob, a range or an unknown ref, rejects with
`QuasitError` and `codes.invalid`, and so does an ancestry question about a commit the
repository does not hold. `holds` asks `cat-file --batch-check` for the object's type. It
answers `false` for a commit that is absent, as one is once history has been rewritten and
collected, and for an object that is not a commit, such as an annotated tag. It rejects when git
reports an error on the way, as for a loose object or its directory that cannot be read, or for
a store the repository borrows objects from through `objects/info/alternates` that is gone, so a
caller can tell a lost commit from most failures. A pack file or pack index that cannot be read
is the exception: git reports the commit as missing without an error, so `holds` answers `false`.
`branch` answers `refs/heads/<branch>` for a local branch's name, for `HEAD` on that branch and
for another symbolic ref to it, and `undefined` for any other name of a commit: a tag, a
remote-tracking ref, an object name, a revision such as `main~1`, a detached `HEAD`, or a name
that a tag and a branch share, which git resolves to the tag. A name that names no commit
rejects as it does for `resolve`. Once the name resolves, `branch` asks
`rev-parse --verify --symbolic-full-name --end-of-options <name>` for the ref it names.
`holds`, `tree`, `read`, `differing` and `commits` take only full object names, in the repository's own
object format: 40 characters for SHA-1 and 64 for SHA-256.

`differing(from, to, paths)` answers the paths of `paths`, in the form an
[overlay](#overlays) names them, whose file is not the same in the trees of the two commits,
sorted: other content, another mode, present in only one of them, or a regular file in one and
something else in the other, a directory, a symbolic link or a submodule entry. A path that holds
no file in either commit, absent or a directory in both, is the same. Only the two trees are
compared, never the history between them, so a file changed and changed back is the same. It runs
one `diff-tree -r -z --no-renames --ignore-submodules=none <from>^{commit} <to>^{commit} --`,
which lists every file that differs as NUL-terminated, unquoted fields, with rename detection off,
so a moved file names both its paths; the paths given are matched in full against that list and
never reach git, so none is read as a pathspec, whatever it holds, a space, a newline or `*`
included. The name of a tree or a blob, and of a commit the repository does not hold, rejects as
a `GitError`; the name of an annotated tag that names a commit is read as that commit.

`commits(from, count, path?)` answers `[{ commit, message, committedAt }, ...]`: at most `count`
commits from `from` along first parents, newest first, each with its full object name, its
subject as git's `%s` reads it, the first paragraph of the message with its lines joined by
spaces, and its committer date in milliseconds since the Unix epoch, or `0` when git reads no
date, as for a commit dated before 1970 or one whose committer line has none. With `path`, only the commits
that changed a file at or below that path relative to their first parent are listed, so a merge
is listed when it brought a change in, and a rename is not followed: a moved directory's history
starts where it was moved to. It runs one
`rev-list --first-parent --no-commit-header --encoding=UTF-8 --format=<format> --max-count=<count> --end-of-options <from> -- <path>`
with `GIT_LITERAL_PATHSPECS=1`, so the path, which comes after `--`, is read as a literal path,
never as an option, pathspec magic or a glob. `rev-list` is plumbing, so no `log.` setting of the
repository changes the answer, and `--encoding=UTF-8` re-encodes every message as UTF-8 whatever
the repository's config asks. Every commit `rev-list` lists is answered: a line of its output that
does not read rejects as a `GitError` rather than be left out.

Every call runs `git` without a shell, through one function. The reads use only `rev-parse`,
`merge-base --is-ancestor`, `ls-tree`, `diff-tree`, `rev-list` and `cat-file`, and none of them writes. `commit` also
runs `config`, to look for hooks, then `hash-object`, `read-tree`, `update-index`, `write-tree`
and `commit-tree`, which write objects and a temporary index outside the repository, and
`advance` runs `check-ref-format`, `symbolic-ref`, `config` and `for-each-ref`, which read, and
`update-ref`, which moves one branch. No call contacts a remote. The repository is treated as
untrusted, so each call is pinned as follows.

- The environment is `PATH` and the variables below, nothing else; no `HOME`, so no user config.
  `commits` adds `GIT_LITERAL_PATHSPECS=1`. `commit` adds `GIT_INDEX_FILE`, naming its temporary index, and `GIT_AUTHOR_NAME`,
  `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL`, which outrank any identity
  the repository's config sets, to the commands that need them.
- `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL=/dev/null` ignore the machine's config files.
- `GIT_TERMINAL_PROMPT=0` keeps git from asking for credentials.
- `GIT_NO_REPLACE_OBJECTS=1` stops a replace ref from swapping one object's content for another.
- `GIT_NO_LAZY_FETCH=1` stops a partial clone from fetching a missing object from its remote.
- `GIT_ALLOW_PROTOCOL=`, an empty list, refuses every transport, `file` included, so no fetch can
  run even where git older than 2.44 ignores `GIT_NO_LAZY_FETCH`. It overrides the repository's
  `protocol.allow` and `protocol.<name>.allow`; `protocol.allow=never` given through the
  environment would not, since a repository's `protocol.<name>.allow` outranks it.
- `GIT_GRAFT_FILE=/dev/null` keeps an `info/grafts` file from rewriting a commit's parents, and
  `advice.graftFileDeprecated=false`, set through `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_0` and
  `GIT_CONFIG_VALUE_0`, keeps git's warning about that file off stderr, where it would read as
  an error.
- `--no-pager` keeps a pager the repository's config names from ever running.
- `--git-dir=<git directory>` names the repository, so git searches for none.
- `--work-tree=/` gives git a working tree it never reads, which a submodule's git directory
  needs when the checkout its config names is gone; the child also runs with `/` as its
  directory, so no path is read relative to the server's.
- `-c safe.directory=<git directory>` exempts the repository from git's ownership check. Git
  applies that check when it discovers a repository, and the tested versions skip it for an
  explicit `--git-dir`, but that exemption is not documented, so the setting stays.
- `-c core.fsmonitor=false` keeps a monitor the repository's config names from running.
- `-c core.hooksPath=/dev/null` points git at a hooks directory that holds nothing. Plumbing runs
  no hook of its own accord, but writing an index runs `post-index-change` and `update-ref` runs
  `reference-transaction`, from the repository's `hooks/` or wherever its `core.hooksPath` points.
  That covers hook files only. Git also runs hooks that config defines, with
  `hook.<name>.command` and `hook.<name>.event`, whatever `core.hooksPath` says, so `commit` and
  `advance` refuse with `codes.invalid` a repository whose config, includes followed, holds any
  `hook.` key, before they write anything; no setting is quoted.
- `-c i18n.commitEncoding=UTF-8` keeps a repository's config from adding an `encoding` header to
  a commit, which would tell readers to decode its UTF-8 message as something else.
- `-c core.splitIndex=false` keeps `commit`'s temporary index whole. With the repository's
  config asking for a split index, git writes the shared part into the git directory and expires
  the repository's own shared index there, which breaks the repository's index.
- `-c core.filesRefLockTimeout=1000` and `-c reftable.lockTimeout=1000` let `update-ref` wait up
  to a second for a branch, or a reftable, that another writer has locked, in the files and the
  reftable ref backends, rather than whatever the repository's config says. A branch moved at
  the same moment then answers `false` once that writer is done instead of failing at once, and
  a lock that is never released fails after a second instead of hanging forever.

A name is resolved with `rev-parse --verify --end-of-options <name>^{commit}`, so it is
never read as an option, and every later command receives only full object names. A name that
holds a colon is refused before git runs: no ref name or object name holds one, and git would read
`:<path>` from the index and `<rev>:<path>` from a tree, where a submodule entry records a commit
that no ref names. A
`cat-file --batch` request is always `<commit>:<path>`: a request starting with `:` would read
the index, and a path holding a newline or a carriage return is refused before it is written.
Git answers a request for an object the store does not hold as missing and still exits 0, so
`read` rejects one as a `GitError` naming the commit and the path, with nothing of git's output;
a path that holds something other than a blob is the package's own refusal.
A failure carries git's own first line of stderr, never the environment. It rejects as a
`GitError`, a `QuasitError` the package exports, so that a caller can tell a failed git command
from the package's own refusals without matching text: git's line can name paths on disk and
values from the repository's config, which a caller may not want to pass on.

An `objects/info/alternates` file is honoured, so a repository that borrows objects from
another store reads them from there. That file, like the repository's config, is in the
operator's hands, not in pushed content.

Limits: a shallow repository answers ancestry wrongly near its boundary, so a caller that
relies on ancestry must refuse one. A repository in an object or ref storage format the
installed `git` does not know fails with git's own message.

### Writing a commit

`commit({ parent, overlay, author: { name, email }, message })` writes an
[overlay](#overlays) over a commit's tree as one new commit and resolves to its full object name.
Nothing but objects is written: no ref moves, and the repository's index and working tree are
never touched. A caller moves a branch to the commit with [`advance`](#moving-a-branch).

- `parent` is the full object name of a commit the repository holds, and the new commit's only
  parent. Any other value rejects.
- The tree is the parent's tree with each path of the overlay set to its text, or removed for
  `null`; every other entry is the parent's, files outside `tasks/` and a task's `cases/`
  included. A path that holds a regular file in the parent keeps its mode, `100644` or
  `100755`; a new path is `100644`. Removing a path the parent lacks changes nothing. A path the
  parent holds as anything but a regular file, such as a symbolic link or a directory, and a
  text below a path the parent holds as a file, reject, as a load of the same overlay over that
  commit refuses them.
- The tree passes through an index, so it is written in git's canonical form. A parent tree that
  only plumbing could have written, with an empty tree entry, a legacy mode such as `100664` or
  entries out of order, comes out with the empty entry dropped, the mode normalised and the
  entries sorted in each directory on the way to a path of the overlay, while every other
  directory keeps the parent's tree as it is, so over such a parent files that change nothing can
  still yield a commit.
- Each blob holds exactly the UTF-8 of its text: `hash-object --no-filters` applies no
  line-ending conversion and no filter, whatever `core.autocrlf` or the repository's attributes
  say.
- The author and the committer are both the identity given, with the current time. The message
  is stored as given, with no line added or stripped. The commit is never signed:
  `commit-tree` runs with `--no-gpg-sign`, so neither `commit.gpgSign` nor `gpg.program` in the
  repository's config comes into play. Git 2.54 ignores `commit.gpgSign` in `commit-tree`
  already; the flag makes sure of it with any version.
- An overlay that leaves the tree as it is rejects with `QuasitError`, `codes.invalid`, and
  `The files change nothing in commit <parent>`, and no commit object is written for it.
- A name or an email that is empty, or that holds a control character, `<` or `>`, rejects, and
  so does one that starts or ends with an ASCII space or one of `. , : ; " \ '`: some versions
  of git drop such characters there without a word, so they are refused. Other white space, such
  as a no-break space, is kept as given. An empty message and a
  message that holds a NUL reject. A name, an email or a message that is not well-formed Unicode,
  such as one with a lone surrogate, or that holds a noncharacter such as U+FFFF or U+FDD0,
  rejects too: git would store the first as U+FFFD and re-encode the second. All of these are
  `codes.invalid` and are checked before anything is written. `identityRule(value)` and
  `messageRule(message)` answer the rule a name or an email, and a message, breaks, such as
  `Expected text`, or `undefined` for one that passes, so a caller can check a value before it
  asks for a commit; `commit` refuses with `Commit author name: `, `Commit author email: ` or
  `Commit message: ` before the same rule.

The tree is built in a temporary index, in a directory that `mkdtemp` makes under the operating
system's temporary directory and that is removed afterwards, also when the call fails: the
texts are written to files there and hashed by one `hash-object -w --no-filters --stdin-paths`,
`read-tree <parent>` fills the index, one `update-index -z --index-info` sets and removes the
paths, `write-tree` writes the tree, and `commit-tree --no-gpg-sign -p <parent> -F - <tree>`
writes the commit with the message on its input. Each call has its own index, so two calls at
once on one repository do not disturb each other. It works in a bare repository and in a
SHA-256 one. Blobs and trees of a call that rejects may stay in the object store, unreachable,
until git collects them.

### Moving a branch

`advance(ref, from, to)` moves the local branch `ref`, a full name such as `refs/heads/main`,
from the commit `from` to the commit `to` with
`update-ref --no-deref --end-of-options <ref> <to> <from>`, which moves it only if it is at
`from` when git holds its lock. It resolves `true` when the branch moved and `false` when it was
elsewhere or did not exist, with nothing changed; of two calls at once from the same commit to
two different commits, exactly one answers `true`; a call whose `from` and `to` are the same
commit changes nothing and answers `true` whenever the branch is at it, however many run at
once. What git says of a branch that is elsewhere differs by ref backend and version, so after
`update-ref` fails the branch itself is read, by its full name with `for-each-ref`: a failure
with the branch still at `from`, such as a lock that is never released, rejects with git's
message. A name outside `refs/heads/`, or one `check-ref-format` refuses, rejects with
`codes.invalid` before anything is written, and so does a `from` or `to` that is no full object
name of a commit the repository holds. A branch that is a symbolic ref rejects with
`codes.invalid`, and `update-ref` runs with `--no-deref`, so nothing but the named ref is
written even if it turned symbolic in between. `update-ref` writes the branch's reflog where the
repository keeps one.
