# @quasit/web

The web page that [`quasit serve`](../server/README.md#web-page) serves at `/ui/` on its API port.
It is a client of the server's [HTTP API](../server/README.md#http-api) and holds no engine logic:
every run, check and save is a request to the server.

## Build and run

`corepack pnpm run build` at the root builds the page into `dist/page`, where the server finds it.
Then serve a workspace with the API and open `http://127.0.0.1:8081/ui/`:

```sh
node packages/server/dist/main.js serve --workspace <path> --memory --api-port 8081 --overlays --save
```

Without `--overlays` the editor can check and run the files only as they are saved. Without
`--save` it cannot save, and says so.

To work on the page itself, run the server as above and start Vite's dev server, which reloads the
page as its sources change and forwards `/runs`, `/files`, `/check`, `/contracts`, `/commit`,
`/settings` and `/tasks` to `127.0.0.1:8081`:

```sh
corepack pnpm --filter @quasit/web dev
```

## Console

The page is a console: a dark sidebar beside a header and the screen in view. The sidebar names the
product and lists one link per screen, each with its icon: **Dashboard** (`#dashboard`),
**Notifications** (`#notifications`), **Workflows** (`#workflows`), **Tasks** (`#tasks`), **Runs**
(`#runs`), **Connections** (`#connections`) and **Settings** (`#settings`). The one in view is marked
as the current page; being links, they also open in a new tab. Dashboard, Notifications, Connections
and Settings are not built yet: each shows its title and says so. **Fold sidebar**, at the sidebar's
foot, folds it to its icons and back; the browser's `localStorage` keeps the choice across a reload.
The [editor](#editor) has no entry of its own: it is at `#files`, which no screen links to. Any other
address opens the runs. The screens stay mounted when another is shown, so each keeps what it holds.

The header starts with the version in view, read from `GET /commit` once when the page loads:
**Published** and the first seven characters of the commit the server runs, or **Working tree** when
the server reads a working tree and so runs no commit. It opens a menu, **Version in view**, which
explains that the version shown is the one viewed, edited and tested, and that workflows run it,
Published or the working tree, and lists that one version as current; arrow keys move in it, and Escape or a click
outside closes it. Beside it is a box to ask for a change to the code, disabled and marked
**Planned**, since asking is not available yet. Then comes the page's last notice, such as an answer
added to the test plan. On the right, when [`GET /settings`](../server/README.md#settings) lists
problems, a warning button counts them ("1 problem", "2 problems") and opens the list, each
problem's code and message in the server's order and words; it closes on Escape. With no problem it
shows nothing. The count comes from the same settings document as the [workflows view](#workflows)
and is read when that one or the [tasks](#tasks) are.

The frame is built from [shadcn/ui](https://ui.shadcn.com) components on Tailwind CSS, themed with
the console's own colours in `src/console.css`: shadcn's variables plus the console's tokens for
drafts, success, failure, warnings, running work and links. The colours follow the system's light or
dark scheme through `prefers-color-scheme`; there is no switch, and the sidebar is dark in both. The
text is set in Hanken Grotesk and code in JetBrains Mono, both variable fonts from Fontsource
bundled with the page, Latin only, so the page loads no font from another origin; the build copies
each font's SIL Open Font License beside it in `dist/page/assets/`. The icons are one SVG sprite in
`src/icons.ts`, drawn by `src/icon.tsx`. The components are copied into `src/components/ui/` as
shadcn ships them, changed only in formatting and import paths, so that directory alone is exempt
from the 100-line cap and the project's own lint rules. The screens share the console's page pieces
built on them: the breadcrumb and title row, tabs, panels, chips, buttons, status marks, links and
tables. The tasks screen uses these and the theme's colours only. The runs, workflows and editor
screens keep their own style sheet, `src/page.css`, and stay light in either scheme.

## Runs

The runs view is three panes, each scrolled on its own: the runs, the selected run's call tree and
the selected call. It only reads: every request it makes is a `GET`.

The run list shows each run's task, status, start, whether it is a test run and its commit, 50 at a
time, newest first, and refreshes every 3 seconds. It can be narrowed to a task's exact name, a
status, and test runs or the others. The URL `#runs?workflow=<id>`, which the
[workflows view](#workflows) links to, narrows it to the runs that workflow started and clears the
other filters; the filter shows the workflow's ID with **Clear**, and stays while a run is opened.
The server filters and pages: the filters are sent to `GET /runs` as `task`, `status`, `test` and
`workflow`, and **Older** asks for the page after the `next` cursor
the last answer gave, as `after`, and is disabled when the answer gave none; **Newer** goes back. The
runs answered are narrowed by the filters again, in case a server ignores them.

A run opens as its call tree, nested in dispatch order. Each row shows the target, the driver, the
status as a glyph and a word, the duration, the error code of a failed call and, in a test run, the
mode (`live`, `pinned`, `mocked` or `refused`) and `unlisted` for a tool bound without its
connection. The tree is a WAI-ARIA tree: Up and Down move, Right expands or enters, Left collapses or
goes to the caller, Home and End go to the ends, and Enter or Space selects. In a run that failed,
the rows from the root to where the failure began are marked. Below any call that failed, was
cancelled or never finished, also one whose caller caught its failure in a run that succeeded, each
host or connection call that succeeded and was not pinned or mocked is marked as completed before
the failure, since its effect may have happened. A line above the tree names where the failure began and
lists those calls. An interrupted run was cut off by the server's end rather than by a failure, so
the line names no origin and lists the calls still open at that point instead.

The URL names the selected call as `#runs/<runId>/<invocationId>`, so a reload and the browser's back
and forward keep it; a run opened without a call selects its root. A run still running refreshes
every 2 seconds and keeps the selection, the collapsed calls and the open sections.

The selected call shows collapsible sections, which stay open or closed from one call to the next;
the first two start open:

- **Input**, and **Output** or, for a call that failed or was cancelled, **Failure**: its code, the
  message its tool reported when the trace kept one, and a link to the call below it where the
  failure began. A value is a tree of disclosures, with large or deep arrays and objects collapsed.
  Four states are labelled and styled apart: a value recorded, shown as JSON even when it is `""`,
  `null`, `{}` or `[]`, with each field the capture policy hid marked as redacted; a value redacted
  whole; a value not recorded; and no output, because the call failed, was cancelled or has not
  finished.
- **Conversation**, for an inference call: the prompts and the model's replies in order, each tool
  call with the reply it got, a submission that validation rejected with the feedback the model was
  given, the correction after it and the accepted answer. A prompt sent again because the model
  answered without submitting is marked. Without a conversation the section says why, as far as the
  trace tells: the test plan answered the call, or it ended before its first prompt, or outside a
  test run the conversation is kept only when the settings set `server.captureConversation: true`.
- **Usage and timing**: the start, the time waited for a slot, the duration, the token counts the
  call reported and those of its whole subtree, each category the trace records, with a count no
  report gave shown as unknown and a sum marked incomplete while a call below has not finished. The
  trace does not count model requests; for an inference call the section counts the model replies in
  the conversation and the provider retries, and lists every retry.
- **Source**, beside the others when the pane is wide and below them when it is narrow: the files of
  the call's task at the run's commit from `GET /runs/<runId>/source/<task>`, `task.yaml` and the
  implementation as two tabs, each read-only in CodeMirror with its file's language. For a host or
  connection call it is the task that made the call, labelled as such. The files are asked for when
  the section is opened, once per task while the run is open. When there is nothing to show it says
  why: the run was a test run under an overlay, whose changed files history does not keep; the run
  pinned no commit because the server read a working tree; or the server's refusal.

**Use as answer** adds the selected call to the test plan as an answer. It is offered only for a host,
connection or inference call that succeeded and whose input and output were both recorded whole, as
JSON objects with no field redacted.

## Workflows

The workflows view, `#workflows`, lists the workflows of the server's
[settings document](../server/README.md#settings), one row each in the document's order: a switch,
the name, the task, the trigger in words (a schedule as its cron expression and zone, a source task
as `polls <source> every <n> s`), the fixed input as compact JSON, and a link to the workflow's
runs. A workflow switched on reads as `on`, or as `broken` when the server lists a problem for it,
whose message the row shows; a workflow switched off reads as `off`. Each state is a word and a
glyph as well as a colour. With no workflow the view says so. Below the table, each problem that
is no workflow's, such as a connection whose secret is unset, is listed with its path and message.

The page reads `GET /settings` when it loads, for the header's problems, and the view reads it again
when it is opened and on **Reload**; nothing polls. A switch
sends `PUT /settings` with the version and the document last read, changed only in that
workflow's `enabled`, so every other field, those the page does not know included, goes back as
read. A stored write shows the answer's document and problems. A `409` `conflict` means the
document changed elsewhere: the view says that the switch was not applied and reads the document
again, once, and does not retry. Only when that read succeeds does it show the new document as the
current one; when it fails, the view says the settings could not be read again and shows the
failure beside the document it had. Any other refusal, such as `400` `invalid` for switching on a workflow
whose task is missing, leaves the switch as the server holds it and shows the message on the row.
The view sends one request at a time: while a read or a write is in flight, every switch and
**Reload** are disabled, and opening the view again starts no read, since the request in flight
brings the document. The view creates, edits, deletes and reorders no workflow.

## Tasks

The tasks screen, `#tasks`, lists the tasks of [`GET /tasks`](../server/README.md#http-api) beside a
**Task sets** panel. A task's set is its name without the last segment, and every prefix of a set is
a set too; a task whose name has one segment is in no set. The panel lists **All tasks** and then the
sets as a tree, each indented under its parent with its last segment, a tile of its first two letters
and how many tasks it and its sub-sets hold. A tile has one of four colours, chosen by a
stable hash of the top set's name, so every set under one top set shares it on every load. Selecting a set narrows the table to it and its
sub-sets under the title "Task set <set>". The set is part of the address as `#tasks?set=<set>`, so a
reload keeps it. **Show** narrows further to all tasks, those a workflow starts or polls, those another
task calls, or the unused ones; the task the server settings name for failures is never unused.

The table has one row per task, in the server's order: the last segment of the name as a link to the
task's page, the full name as its tooltip, with the description beneath; the set, in the monospace
face, as a link to the list narrowed to it; its kind, **TypeScript**, **Prompt** or the driver's own
name; who starts it, as the workflows of the settings document that start it and those whose trigger
polls it, marked "(polls)", or **Told about failures** for the failure task; and the other tasks that
bind it, each by the last segment of its name with the full name as its tooltip. An empty cell shows a dash. With no row to show, the table reads **No tasks match**, then
"Nothing in <set> matches this filter." in a set, or "Every task is in use by a workflow or another
task." for the unused across all tasks. A workspace that does not load is answered `400`: the screen
shows the server's message, and the header's problems button lists the details. The tasks are read
when the page loads and each time the screen is opened, and the settings document is read with them.

A task's page is `#tasks/<name>`, the name escaped as one segment, as in
`#tasks/support%2Froute-ticket`; an unknown task says so and links back to the list. A further
segment names a tab; the page has one, **Overview**, which opens for any. The page shows a breadcrumb
back to the tasks through the name's segments, each set's a link to the list narrowed to it; the last
segment of the name as the title, with the full name as its tooltip; chips for its kind, for the commit the
server runs (**Published** and its first seven characters) and, for a task whose files a checkout
does not own, for files from a mount, and the description, or **No description yet.** The overview is
one panel of three labelled columns joined by arrows. **Started by** lists the workflows that start
the task, each with its trigger in words, after **Off** or **Broken** when it starts nothing, and
then the tasks that call it; with none it says **Nothing starts it**. When one workflow alone starts
the task, the arrow carries its fixed input, cut to its first two fields. **Task** is the task itself.
A task's box, in any column, shows the last segment of its name, and a tool's its full target.
**May call** lists what it may call, in the manifest's order, each with its kind (**Task**, **Prompt
task**, or **Tool** and the target's namespace), its alias when that is not the target's last
segment, and the property names its `with` pins; with nothing it says it is granted no tools. A
workflow links to the workflows and a task to its page. Past eight boxes a column shows eight and
**Show all** with the count. Below it, the task's ten newest runs, refreshed every 3 seconds, show
each run's status as an icon and a word, a link to the run, who started it (the workflow, **Test** or
**By hand**), when, how long it took and its commit, when any run names one. A run summary has no
duration, so each finished run's trace is read once for it. The list stays mounted under a page and
keeps its **Show** choice; one page is mounted at a time.

## Editor

The editor, at `#files`, lists the workspace's task files from `GET /files` and opens each in CodeMirror, with
TypeScript, YAML or Markdown highlighting by extension. Changes, new files and deletions are kept
in the browser's `localStorage` as an overlay over the files on disk, so they survive a reload and
reach the disk only through Save. Each change keeps the server's text it was made from. Each changed
file is marked, and can be reverted alone or with all the others.

When the server's file no longer is the text a change was made from, because it changed on disk or
because another workspace is now served on the same port, the change is marked as a conflict. It is
left out of Check and Test run, with a note that says so, and Save is disabled until every conflict
is resolved: **Revert file** drops the change, and **Keep mine** keeps it, made from the server's
current text. While the files cannot be read from `GET /files`, the page shows the failure and
Check, Test run and Save are disabled.

- **Check** sends the overlay to `POST /check` and lists the diagnostics, which also mark the code.
  Selecting one opens its file at its line. The generated `types.d.ts` files open read-only.
- **Test run** takes the input, the targets to run live, one per line, and the answers as JSON, and
  starts a test run of the open file's task under the overlay. The input and the answers survive a
  reload; the live targets do not, so a test run against another workspace calls nothing for real
  unless asked again. The last five test runs of the session are listed, and each opens its trace in
  the panel.
- **Save** writes the overlay into the working tree through `POST /files`. The files it answers are
  the new base: each change saved as it still is is dropped, and one edited while the save was
  pending is kept.
- **Contracts** lists the contracts from `GET /contracts`.

The task of the open file is its directory's path under `tasks/`, or the `name` its
`task.yaml` gives on a line of its own; the panel lets another name be typed. The page shows every text it receives as text: it builds no markup, link or code
from a task, a run or a message.
