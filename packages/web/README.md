# @quasit/web

The web page that [`quasit serve`](../server/README.md#web-page) serves at `/ui/` on its API port.
It is a client of the server's [HTTP API](../server/README.md#http-api) and holds no engine logic:
every run, check and write is a request to the server, made by a function of
[`@quasit/api`](../api/README.md)'s generated client and sent by the page's one sender, `via` in
`src/api/client.ts`. What it answers has the type generated from the API's document, which the page
neither converts nor checks. The rule of a task's saved cases is the
[catalog's](../catalog/README.md#case-files), imported from its entry `@quasit/catalog/case` alone,
the only one a browser can load.

## Build and run

`corepack pnpm run build` at the root builds the page into `dist/page`, where the server finds it.
Then serve a branch of a workspace's git repository with the API and open
`http://127.0.0.1:8081/ui/`:

```sh
node packages/server/dist/main.js serve --workspace <path> --ref main --publish --overlays --memory --api-port 8081
```

`--ref` and `--publish` give the server [a draft](#the-draft), without which the page edits no
task's code, though it still changes the workflows, the connections and their secrets;
`--overlays` lets it list, check and test the tasks with the draft's changes.

To work on the page itself, run the server as above and start Vite's dev server, which reloads the
page as its sources change and forwards `/runs`, `/files`, `/check`, `/contracts`, `/commit`,
`/draft`, `/history`, `/settings`, `/tasks`, `/workflows`, `/server`, `/secrets` and `/v2` to
`127.0.0.1:8081`:

```sh
corepack pnpm --filter @quasit/web dev
```

## Console

The page is a console: a sidebar and a header on one dark surface, and the screen in view in a
rounded container inset from the window's edge, which scrolls on its own. The sidebar names the
product and lists one link per screen, each with its icon: **Dashboard** (`#dashboard`),
**Notifications** (`#notifications`), **Workflows** (`#workflows`), **Tasks** (`#tasks`), **Runs**
(`#runs`), **Connections** (`#connections`) and **Settings** (`#settings`). The one in view is marked
as the current page; being links, they also open in a new tab. Notifications carries a count of what
needs attention, the [notifications](#notifications) screen's failed runs and problems, and none when
nothing does. Dashboard and Settings are not built yet: each shows its title and says so. **Fold
sidebar**, at the sidebar's foot, folds it to its icons, without the count, and back; the browser's
`localStorage` keeps the choice across a reload.
What the page kept there and cannot read back as what it keeps counts as nothing kept.
The [draft's review](#draft-review), at `#draft`, has no entry of its own: the header opens it. Any
other address opens the runs. The runs, the tasks, the workflows and the connections stay mounted when another screen is shown, so each keeps what it holds; the notifications and the draft's review are drawn only while
shown, the notifications' filter being in the address and their runs in what the sidebar's count
reads.
Every request the page sends, a write as much as a read, fails when no whole answer has come in 70
seconds, past the 60 the server gives a check or a read of the workspace. A write that fails so, or
on a dropped connection, may still have been applied, so the page never reports it as refused or as
done.
A screen that throws while it renders shows the error and **Reload the page** in its place, and only
there: the sidebar, the header and the other screens stay as they are, and opening another address
shows its screen again.
The page shows every text it receives as text: it builds no markup, link or code from a task, a run or
a message.

The header starts with the version the page shows, by the [saved tasks](#saved-tasks): **Published**
and under it "Version 4, 12 Dec, 17:05", the number of what is live among all that was published or
rolled back to, with the time that it became so, the year added in another one; or "Nothing
published yet". A change of the settings is no other version. While the Draft changes any task it
shows instead the draft's violet dot, **Draft** and how many tasks it changes, "3 changed tasks", in
a dashed violet border, and a dashed violet rule runs along the top of the screen's container. Tasks
are compared by what they hold, so a text that was typed back is no change. A case counts for its
task and is compared by its version, so one that was typed back still counts. When the Draft or what
is live could not be read, the button shows the failure mark and, in red, "Draft not read", or
"Version not read", beside what was read before too, and never a draft without changes. It opens
**Version**: Published, with the same line; then the number of changed tasks where the button tells of
a failure in its place; then why the Draft or what is live could not be read, with
**Try again**, or "No changes. Editing a task’s code starts a draft." Escape or a click outside closes
it. Beside it, while the Draft changes any task or could not be read, **Review**, solid violet, opens
the [draft's review](#draft-review). Then comes a box to ask for a change to the code, disabled and marked
**Planned**, since asking is not available yet. On the right, when [`GET /settings`](../server/README.md#settings) lists
problems, a warning button counts them ("1 problem", "2 problems") and opens the
[notifications](#notifications) narrowed to them. With no problem it shows nothing. The count comes
from the settings document, read when the page loads and when the [notifications](#notifications),
the [workflows](#workflows), the [tasks](#tasks), the [runs](#runs), the
[connections](#connections) or the [draft's review](#draft-review) are opened.

The frame is built from [shadcn/ui](https://ui.shadcn.com) components on Tailwind CSS, themed with
the console's own colours in `src/console.css`: shadcn's variables plus the console's tokens for
drafts, success, failure, warnings, running work and links. The colours follow the system's light or
dark scheme through `prefers-color-scheme`; there is no switch. The surface under the sidebar and the
header is dark in both, and its controls take the dark scheme's colours; the container is white in the
light scheme and the dark scheme's panel colour, outlined, in the dark one. The
text is set in Hanken Grotesk and code in JetBrains Mono, both variable fonts from Fontsource
bundled with the page, Latin only, so the page loads no font from another origin; the build copies
each font's SIL Open Font License beside it in `dist/page/assets/`. The icons are one SVG sprite in
`src/controls/icons.ts`, drawn by `src/controls/icon.tsx`. The components are copied into `src/components/ui/` as
shadcn ships them, changed only in formatting and import paths, so that directory alone is exempt
from the file-length limit and the project's own lint rules. The screens share the console's page pieces
built on them: the breadcrumb and title row, tabs, panels, chips, buttons, status marks, links and
tables. The tasks and runs screens use these and the theme's colours only, but for a model's
conversation on a run's page, which has its own rules in `src/page.css`.

### The deployed commit

The screens that still go by the workspace's files follow the commit the server runs without a
reload. A draft with changes keeps the commit it was made on through a pull, so reading it does not
tell that another was deployed: every read of the draft is followed by a read of `GET /commit` begun
after it, which reads of the draft that end while one is in flight share. The answer to a write or a
revert, which names the commit the draft is on, is followed by one only when that is not the commit
known. The commit is read one read at a time, so an older answer never replaces a newer one. An
answer with the same commit changes nothing, and so does a read that fails, which the next read of
the draft tries again.

Another commit, another Draft or another version makes no screen anew, since somebody can be typing
in it. Each screen reads again what it shows.

## The draft

On a server that keeps [a draft](../server/README.md#drafts), one started with `--ref` and
`--publish`, the console edits the server's one draft: the changes not yet published, as a git
working tree holds uncommitted changes. There is no switch between Published and the draft: the page
always shows the working state, Published with the draft's changes over it. A draft with no files is
clean, the same as none. A server without a draft answers its routes `404`, or `403`
`publish_off`, and the console's code is then read-only.

The draft is read when a task's page opens, except while something typed or reverted is not stored. Answers apply in the order their
reads began, so an older answer never replaces a newer one or what a write answered since; a read
that fails keeps what was read before.

Typing into a task's Code tab changes the draft. A file the page typed in is the page's own until a
write that carried its current text is answered, whatever that text is, one put back to the draft's
or Published's included: the page never judges a text stored from what it last read. The page writes
a second after typing pauses, one write at a time: the draft as last answered with the page's texts
laid over it, over the version last answered. Text typed while a write is in flight is written as
soon as that write is answered. When another window wrote it first, the
server refuses the write with `409`: the page reads the draft again, lays the same texts over it,
less any reverted meanwhile, and writes once more; a second refusal in a row is a failure. A text
equal to Published's takes its
file out of the draft. Typing a character and taking it back costs one write, which stores what the
draft already held; over a clean draft it stores one without files, which is still clean. Two windows that type in the same file each hold it as their own, and the one whose write is
answered last wins it, a put-back included; a file only the other window typed in is left as it is.
A write refused or not answered keeps every text and revert, says why with **Try again** in the Code
tab's bar, and sends nothing more until the next
change or **Try again**, so a server that keeps refusing gets one request for each. After a write
whose answer was lost, **Try again** writes over the version last answered; when the lost write was
applied that is refused with `409`, and the page's texts are written over the draft it then reads. A
read that finds the server keeps no draft any more leaves no draft: no files, nothing to send and
no draft words. Closing or reloading the page asks first while anything typed is not saved that a
screen told [`setPending`](#saved-tasks) of, which the Code tab does not do yet.

A file belongs to the nearest task of the working state that holds it: Published's tasks, each one
whose `task.yaml` the draft holds, and so each one it adds and each one it deletes, which still owns
its files so that it can be reverted. A task the draft adds inside another is its own, and stays when the other is reverted.

**Revert task**, in a task's Code tab bar while the draft holds a file of the task's own, and on the
page of a task the draft deletes, asks "Revert <task> to Published? Its 1 changed file returns to
the published version. This cannot be undone." with **Revert task** and **Cancel**. It is not offered while Published's
tasks could not be read, as nobody knows then what a revert would leave. For a task only the draft has, which the
revert removes, it asks "Remove <task> from the draft? It is not published, so its 2 files are lost.
This cannot be undone." No screen offers to revert every change. Confirmed, a
revert drops the page's texts it covers, waits for a write in flight to be answered, reads the
draft, takes out of what it read every file of the task, or every file, lays the page's other texts
over it and writes that over the version read, never a deletion of the draft; a file another window
added to the task meanwhile goes too, and after a `409` it reads and writes once more, a second
refusal being a failure. Only once it is stored does the toast say "Reverted <task> to Published.",
or "Removed <task> from the draft." A revert that could not be stored stays pending, is shown as reverted,
and says so in the Code tab's bar with **Try again**, which reads and
writes it again with the texts typed meanwhile. A write in flight when a revert is confirmed may
already have stored a file the revert covers, which the revert then takes out; refused with a `409`,
it is written again without the text typed into that file. Nothing typed into the files the revert
covers before it is confirmed is sent after it, and text typed while it runs, the same text
included, is written as soon as it is answered. The editor then shows Published's text, its history
dropped, so Undo does not bring the change back. After **Cancel**, focus goes back to the button
that asked; once a confirmed **Revert task** button is gone, to the editor, else to the tab in view.

## Saved tasks

`src/saved/` is what screens build on that go by the
[API of saved tasks](../server/README.md#api-of-saved-tasks-and-cases) in place of the workspace's
files. The header, the [runs](#runs), the [connections](#connections), the [workflows](#workflows)
and the [draft's review](#draft-review) do. Each store there has `snapshot`, `subscribe` and, for a
component, `useSnapshot`, and holds the `value` read last and the `error` of a later read that
failed. While the workspace was never read, each has the error of that.

| Module         | Gives                                                                               |
| -------------- | ----------------------------------------------------------------------------------- |
| `workspace.ts` | `workspace`, the one poll of the page, and `onAnotherHistory`                       |
| `members.ts`   | `draft` and `live` with their tasks whole, `readCases`, and `taskAt` for an address |
| `settings.ts`  | `settings`, the live ones, and `connectionAt` for an address                        |
| `links.ts`     | `callersOf`, `usersOf` and `reachedFrom`, all by ID                                 |
| `command.ts`   | `saveEdits`, `changeSettings`, `startRun`, and `commandOf` for any other command    |
| `pending.ts`   | `setPending` for what is typed and not saved, `isPending`, `useIsPending`, `flush`  |

- The workspace is read every 5 seconds while the page is visible, every second while the Draft is
  checked, and after each command. An answer replaces another by its `visibleSeq`. One of another
  installation or restore epoch drops all that is shown, but not the versions of tasks and cases that
  were read, which are the same there.
- The Draft is read again with another `draftId`, what is live with another `liveSnapshotId`, and the
  settings with another `liveId` or other connections that could not be built, after each change of them
  by `changeEntry`, and after a refused `changeSettings`, since nothing tells the page that the server was
  started again. What failed, or came too late, is read again with the next poll. A version of a task or a
  case is read once.
- `changeSettings` takes the settings that its author saw. `saveEdits` takes the version that the author
  began from of each member that is edited, and the names that no task had. Of another task that an edit
  chooses or gives a case to, a screen keeps the ID, and takes its name and its version from `draft` at
  the moment of the save. If one of these is another by then, the change is refused. After a save its
  answer has the new versions.
- `flush` saves one place after the other, and before each one `draft` shows what was saved until then. If
  the Draft cannot be read, the rest stays typed. A `flush` begun meanwhile waits for the one before. All
  settings that are typed on a page are one place, since one save of them refuses another.
- None of these is a key that makes a screen anew, since each can change while somebody types.

A command is sent under the name of what the user does, such as `publish`. While one of that name is not
settled, another is not sent, and its caller gets nothing. The request is made once and kept, and the same
bytes are sent each time. After no answer, one that is not in the form of the API, `202`, `403`, `410` or
a `5xx` the command is looked up by its receipt and sent again, three times. Its state is then `unknown`:
the screen says that it is not known whether it was carried out, and offers `askAgain`, or `giveUp`,
which forgets it. It is never told as failed. The promise of the command settles only once the outcome is
known or given up. `outcome` keeps what came of it until the next one begins, for a screen that was drawn
anew meanwhile, and the error of the last try while it is unknown. A secret in the request is held
nowhere else. It goes once the command is settled or given up and the workspace was read again, after a
refused change also the settings.

A journey through the page is a test under `test/console/` at the root. It calls `openedConsole` first,
which opens a server on a database of its own and has the page's `fetch` go to it, and imports the
page's modules after that. Its `restart` closes the server and opens another one on the same database.

## Draft review

`#draft` shows what publishing the Draft of the [saved tasks](#saved-tasks) would change of what is
live, and publishes it. The server works all of it out: the page opens a review, has it examined, and
shows what the examination answers. Under the title it says how many tasks change and which, "On top
of Published · 2 changed tasks: triage, route". Without changes it says "No changed tasks. Published
is what runs." and **Nothing to publish**.

What was typed on any screen is saved first, since a review is of what is saved. When that fails, or
is not known after 10 seconds, no review is opened, and the page says so with **Try again**. When it is
not known whether a review was opened, **Ask again** looks it up and **Open another** leaves it. The
page keeps one review while other screens are shown. Coming back opens another only when the Draft is
another by then or something typed is not saved. One that does not hold any more stays with the reason
until **Review again** is pressed, and one that was refused for another reason until something typed
is not saved.

The left column has these panels:

- **Publish** names the workflows that do something else once this is published, and has the button,
  off with why: until the check has ended, from a check that could not be read until one is, while
  something stands against the changes, and while something is not accepted.
- **Changed tasks** has each task that changes, or of which a case does, by name, with a link to its
  page and the fields that differ, or "New" or "Removed".
- **Check** says "Check passed: no errors in" what changes, or how many errors there are, with a line
  for each, for each task that cannot be used and for each workflow that could not start any more,
  with why. Nobody can accept one of these. A server that is busy or late is asked again after 1, 3,
  5 and 10 seconds, and then the panel says so with **Check again**; it is never told as a check that
  failed. The review is opened with no cases to run, and the panel says that none were run and of how
  many cases nothing is known.

In the right column **To accept** has a box for each tool that the server could not ask for, with what
its use was checked against instead. A box is ticked once the server has the acceptance, and stays so.
While something else stands against the changes the server takes none, so the boxes are off, as they
are once the review does not hold any more or its check could not be read.
**Called by** lists the tasks that stay as they are and call one that changes, and the workflows that
could not start before either, which keep nobody from publishing. In a window below 768 pixels the
columns stand below each other.

A review ends: with its time, which the server counts, with a change of the settings, of a secret, of
a connection or its tools, once something else is live, and with a save of something that it rests
on. One with more than a check can read or tell is of no use either, until the Draft is smaller. The
page has the server look at it again when the Draft or what is live is another, and when its
time is over. Once it does not hold any more the **Publish** panel says why, with **Review again**.
What is shown stays until then. A later save of anything else leaves it good, and the panel says "The
draft has newer changes, which this review does not have."

**Publish** asks for a message, which starts as "Update <task>" or "Update 2 tasks"; **Publish now** is
off while it is blank, and **Cancel** or Escape goes back. It is sent as the
[command](#saved-tasks) `publish`. Until its outcome is known a modal dialog, which Escape does not
close, holds the page still. The address can still move, as with the browser's Back, and a refusal
then brings the page back to `#draft`.

- Done: a toast names the version, how many tasks it changed and the workflows that it is live for, or
  says that another version was published since.
- Refused: the panel says why under **Publish refused**, with **Review again** where only that helps.
- Not known: after the command was looked up and sent again in vain, the dialog says that the server
  did not confirm it, with **Check again** and **Close**. It is never told as refused. After **Close**
  the page asks the server how the review stands, each time that it looks at it. Once that says that it
  was used, the toast tells it as done and the page opens another, also where a second **Publish now**
  was refused for it.

Once the dialog closes, the focus goes to the title, or to the refusal. A button that goes as it is
pressed, such as **Review again**, gives it to the title too.

## Notifications

The notifications screen, `#notifications`, lists under **Needs attention** what needs it: first the
runs that failed today, are not tests and are not marked as seen, the latest failure first, then the problems of
[`GET /settings`](../server/README.md#settings) in the server's order. **Show** narrows the list to
**Everything**, **Problems** or **Failed runs**, and the address holds the choice as
`#notifications?show=problems` or `?show=failed`. A chip beside the heading counts the rows listed:
"3 need attention" with both kinds, "2 problems" or "1 failed run" with one, or **All clear**; with
no row a sentence says that nothing has failed today and every workflow can run, that there are no
problems, or that no run has failed today.

The failed runs are one `GET /runs?status=failed&test=false&limit=100`, of which those that failed
since the browser's local midnight count, the midnight worked out at each read. A run counts by when
it failed, so one that started the day before still does. The server lists runs by their start, so a
run that started before the 100 read and failed after them is not listed. It is read when the page
loads, every 60 seconds while the page is visible, and at once when the screen is opened; the
sidebar's count shares it, adding the problems of the settings document the header holds. A read
that fails keeps what the last one answered and shows the failure with **Try again**: its rows stay
listed, as do the rows of the other read, but with no row left the panel is not drawn, since the
sentence for nothing to attend to would speak for the read that failed. When all 100 runs read need
attention, a sentence under the rows says that the newest 100 are shown and links to the runs
narrowed to failed ones.

A failed run's row shows its short ID and the task's last segment, how it failed, when it started
("Today 03:12:11") after the name of the workflow that started it, if one did, and **Open run** with
its short ID. How it failed is read from the run's trace once per run while the page is loaded, at
most five at a time and only for the rows shown: the first call to fail and its error, or the error
the run ended with before its first call, as the run page words them, then "A write had already
completed." when one of its writes had. Until then the row reads "Reading the
run…", and after a failed read "The run could not be read." A problem's row names what its path is
about: a connection, opened at `#connections/<name>`; a workflow by its name in the same settings
answer, opened on its Configuration tab; the task told about failures, which opens Settings; the
workspace; or the server. It shows the server's message and "Now".

**Mark failed runs as seen**, shown with the panel while a failed run needs attention, whatever
**Show** lists, keeps when the last of them failed in the browser's `localStorage`, and says how many
it marked. A run that failed then or earlier is neither listed nor counted again; it stays on the
Runs screens. A page keeps the later of that time and the one another page of the same browser kept
before it. What the browser kept and cannot read back as a time counts as nothing kept. The server
keeps no such mark, so each browser has its own.

## Runs

The runs screen, `#runs`, only reads: opening a run never runs anything. It goes by the
[API of saved tasks](#saved-tasks). The figures and the chart of a period do not yet, so they are not
on it.

The filters, **Workflow** (each workflow of the live settings by name), **Task** (each live task),
**Status** and **Started by** (**Anything**, **Not tests**, **Tests only**, **By hand**), are sent to
`GET /v2/runs` as `workflow`, `task`, `status`, `test` and `origin`; By hand is `origin=request` with
`test=false`. A run is found by the name that its task had when the run was queued. The address
`#runs?workflow=<id>` sets the Workflow filter alone, and `#runs?status=<status>` the Status filter,
one or both; changing a filter leaves that address. A name or an ID that is not live any more stays
among the choices while it is the one chosen.

**Recent runs, newest first** is a table of each run's status as an icon and a word, its ID as the
first eight characters linking to its page with the full ID as the tooltip, the task's last segment
linking to its page, who started it, when it got its turn ("Today 09:13:58", "Yesterday …",
"24 Dec 07:00:00", or "Queued today …" for one that has not, or never did, or was cancelled, of which
it is not kept), and how long it took from then ("… so far" while it goes on, a dash for a run of
which its turn or its end has no time). Who
started it is the workflow by name, linking to the workflows; **Test**; **By hand**, with the workflow
when one is named; **Told about a failure** for the server's failure task; or **Not known**. A failed
run's row is tinted. With no run to show the table reads **No runs match these filters**.

One request looks at a bounded number of runs, and can find few or none though others follow. The
list shows what each request found at once, and goes on by itself until it has 50 runs, or for 3
requests. After that, while there can be older runs, it says that those were not looked at, and
**Show older runs** looks for 50 more in the same way, up to 500; past those a line says to narrow
the filters to see older runs. While the screen is shown the list is read again 3 seconds after each
read has ended, from its newest run: as many runs as it shows, with no more requests than it took to
find them. If more new runs came than these requests look at, the last ones go off the list, and
**Show older runs** finds them again. Changing a filter begins a new list, and that, like leaving
the screen, ends a request that is under way. The list stays mounted under a run's page, so it keeps
its filters.

A run's page is `#runs/<runId>`, with the selected call as `#runs/<runId>/<path>` by its path in the
run, so a reload and the browser's back and forward keep it; without a call the first is selected. A
run that is not over is read again every 2 seconds, and so is one whose tasks could not be read in
time. For a run that is not there, or not any more, the page says so and stops asking. The header
shows the short ID and the status, and under it the task, who started it ("started by <workflow>",
"started by hand", "a test", "told about a failure"), when, and how long it took. Under the header
is what the status does not tell: that the run was stopped at its time limit, why it did nothing,
that it ended or was stopped before its first call, or that it is not known what became of one of
its calls. A test run says there that the test can have answered its calls in place of the tools, as
the API does not tell that of each call. **Open task** opens the task's page.

**Stop run** is there while the run is not over, and sends `POST /v2/runs/<runId>/cancel`. The page
then says that the run is asked to stop, and says so if it was too late because the run had ended by
then. **Run again** starts the task of the run through `POST /v2/runs` with the input of the run's
first call, and opens the new run if the run's page is still in view when the answer comes. It runs
the task as it is live now, which a note under the calls says. It is enabled only for a run a person
started by hand, not a test, of which the input is told. Both are [commands](#saved-tasks): each is
disabled while its request is in flight, also after the page was left and opened again. If nobody
can tell whether it was carried out the page says that, with **Ask again** and **Leave it**. After a
stop of which the answer was lost, that the run is not there tells nothing of the stop.

**Calls, in the order they ran** is a tree of the calls nested by caller: each row shows the status,
what the call targets (a model, a task, a built-in tool or a connection's tool), the name (a task by
its last segment, a tool by its full name), a chip if it is not known whether the call changed
something, the status word, how long it took, the output in brief or how it failed, and a bar of when
it ran in the run. When a tool answered is not recorded, so its row has no duration. The tree is one
tab stop: Up, Down, Home and End move and select. Under it a line says why the calls are not all that
the run did, if they are not, and a note says why a run that a workflow or the server started cannot
be run again.

The selected call's panel shows its name and status, how it failed, and whether its effect is not
known; its **Input** and **Output** as JSON, a recorded `null` as `null`, with a line saying why one is
not there, and a value nested more than 100 levels deep cut there and marked; **Timing**, when it
started into the run and how long it took, with each time the model was asked again and why; for an
inference call the **Tokens** it reported (new input, cached input read and written, reasoning, the
answer without its reasoning, and the total), marked incomplete when the call reported only part of
them; and **Code that ran**: for a task its source as the run was carried out with it, from
`GET /v2/runs/<runId>/source/<taskId>`, and for a tool its kind and the shapes of the input and output
it recorded. After these come the conversation of an inference call, or why there is none to show,
and a line if something of the call is missing. A turn that the model was asked for again is in the
conversation once, with its last answer.

## Workflows

The workflows screen, `#workflows`, lists the workflows of the live settings by their names, from
`GET /v2/settings` with the published tasks. With none a note says so. Each has a row: its switch, its
name linking to its page, the last segment of its task's name linking to the task, with the whole name as
its tooltip, the trigger in words
("polls claim-tickets every 60 s", or a schedule's cron expression and time zone), the status and time
of its newest run ("Not yet" without one), and **Run once now** where a schedule starts it. A dash
stands for what could not be read, or is not read yet. The newest runs are read again every three
seconds while the screen is shown. What keeps a workflow from running, and when it next runs, are not
shown.

The switch sends one `switchWorkflow` for that workflow alone. Before it is switched on, the console
says what it will do and asks. That names the published tasks, so until they are read the switch waits, and
says why in a toast when it is pressed. A workflow that changed on the server since it was asked about is not
switched on, and where only something else of the settings changed the switch is sent again.
**Run once now** starts the workflow's task with its input, switched on or not. What applies at once
says what came of it in a toast at the foot of the screen, with the server's reasons where it refuses.
Where the workflow is no more as it was shown, the toast of a run names no task and no input. When nobody
can tell what came of a switch or of a run, the question or else the row says so until the user asks again
or leaves it.

A toast closes by itself 8 seconds after it is shown, on **Dismiss**, or when the next one replaces it
and starts the 8 seconds again. It does not close while the pointer is over it or the keyboard focus
is inside it, and gets a fresh 8 seconds once both have left. A screen reader is told each toast once,
and the text stays for it after the toast closes.

A workflow's page, `#workflows/<id>`, has its name, its switch and **Run once now**. Its tab is part of
the address (`/runs` or `/code`).

- **Runs** charts the workflow's runs of the last 24 hours per hour, with the day's runs and
  failures under the chart and the time of the failure when there was only one, and lists its runs
  as the runs screen does. The tab's count is the day's runs.
- **Code** shows the source of the published task, read only, which other workflows start the same
  task, and **Open task to edit**, which opens the task.

The console has no form to add, change or delete a workflow yet.

## Tasks

The tasks screen, `#tasks`, lists the [working state's tasks](#the-working-states-tasks) beside a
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
bind it, each by the last segment of its name with the full name as its tooltip. While the draft
changes any file a last column, **Last changed**, marks in the draft's violet a task the draft adds
"In draft" and one it changes "Changed in draft", or either "In draft" while Published's tasks could
not be read; the server gives no date for the others. An empty
cell shows a dash. With no row to show, the table reads **No tasks match**, then
"Nothing in <set> matches this filter." in a set, or "Every task is in use by a workflow or another
task." for the unused across all tasks. A task that does not load has a
row too, last in its set, with why as its description, the file named as in the
[Code tab](#a-tasks-page) and then the error, and a dash as its kind.

### The working state's tasks

The task list and a task's page with its test panel show the tasks as [the draft](#the-draft) has them: with files in the
draft, those `POST /tasks` answers for them as the overlay, and otherwise those of
[`GET /tasks`](../server/README.md#http-api). One store, `src/tasks/working.ts`, reads them for all
of these: once the draft was first read, or could not be, again when a write or a read of the draft
leaves other files stored in it, never for text not stored yet, when the page shows
[another commit](#the-deployed-commit), and each time the tasks screen is opened. An answer for an
earlier state of the draft is dropped. The runs screen, the workflows and the connections describe
what is deployed, so they read `GET /tasks` whatever the draft holds, and take one task there that
does not load as a read that failed, since nobody knows what that task binds; why names the file by its
whole path.

An answer lists the tasks that load and the directories whose task does not, so a `task.yaml` that no
longer parses, or an implementation that does not compile, leaves every other task current. A task's
name is its directory below `tasks/`, so a task has one address, `#tasks/<name>`, whether it loads or
not. While it does not, its page has the Overview and Code tabs alone and asks for no runs. It shows Code
unless the address names Overview; another tab named is in view again once the task loads. An address
that names no tab becomes the Code tab's then, or Overview's when that was in view as the task stopped
loading, so whoever repairs the task stays where they are. The overview draws such a task without a
kind and says that what it may call is not known. The test panel is hidden meanwhile and
keeps its modes and pins, unless the page is left or made anew, as when
[another commit](#the-deployed-commit) is deployed; the focus, if it was in the panel, is lost.

What a task that does not load calls is not known: no other task's **Called by** names it, and a task
only it calls is among the unused, unless a workflow starts or polls that one or it is the failure
task. The server answers none of the [deployed files](../server/README.md#http-api) while a deployed
task does not load, so a page then shows only the files the draft holds.

A workspace can still be refused as a whole, as when its `mounts.yaml` is broken. The tasks read
before then stay as they were, or those of `GET /tasks` when none were, and the list and an open task's page say why over them, and that they may not be up to date. They are of an
earlier state of the draft: a task the draft added since is not among them, and one it deleted or
dropped since still is. With none read before, no task's page can be opened. When only the read of
Published's own tasks fails, the older list of them stands, and **New task** can stay offered on it. On a server started without
`--overlays` the tasks of `GET /tasks` stay, with a sentence that says so.

### New task

On a server that keeps a draft, while the last read of the draft and that of its tasks succeeded, no
read of the tasks is under way for a draft stored since, everything typed or reverted is stored and
Published's tasks are known, the list has **New task**, or "New task in <set>" while it is narrowed
to a set, except a set that holds none of the tasks shown or that a task's files cannot go into. It
opens a dialog that asks for the **Name** and the **Kind**, TypeScript or Prompt. The name is one
segment of the task's: letters, digits, hyphens, underscores and dots, not starting with a dot, not
`cases`, and short enough for the 1,024 bytes a draft allows a file's path. It is refused when a
task of the working state or of Published, one that does not load included, has the full name, when
the draft holds a file in its directory, when it is a task file's, `task.yaml`, `task.ts` or
`task.md`, which can be no directory
of a task or a set, and when it is the name of a mount. **Create in draft** is off while the name is
refused; Escape or **Cancel** closes the dialog, and the focus goes back to the button. The dialog
also closes when **New task** is no longer offered and when the address changes.

Create writes two files into the draft, as typing does but without the pause:
`tasks/<set>/<name>/task.yaml`, with a placeholder description, an input and an output that are
empty objects and no tools, and `task.ts`, which returns an empty object, or for a prompt `task.md`,
one sentence. They are sent in one request, over the draft as the page last knew it, and never
again: when it is refused or not answered, the page stays where it is and reads the draft
again, and the tasks when it or the deployed commit is another, and a toast says "The draft was changed elsewhere, and the task <name> was not created."
after a `409` `conflict`, or else why. Only when something typed or reverted meanwhile is being written is the
draft not read then: a revert's write begins with a read of its own and a typed text's reads the draft when the server refuses it as a `conflict`, and when that write
fails otherwise the page shows the draft as it last knew it until the next read. Both pass the check and can be tested with the input `{}`; a
prompt's manifest names `openai/gpt-4.1`, since it must name a model, so its test needs that model's
provider. Once the draft is stored the page goes to the new task's Code tab, which says that it is
reading the tasks until they are read; then a toast says "Created <name> in <set>, in the draft.
Published is unchanged." When the address is another by then than it was at **Create in draft**,
the page stays where it is and only the toast says so.

### A task's page

A task's page is `#tasks/<name>`, the name escaped as one segment, as in
`#tasks/support%2Froute-ticket`; an unknown task says so and links back to the list. A further
segment names a tab, **Overview**, **Code**, **Test**, **Runs**, **Workflows** or **History**; any other opens Overview. The page shows a breadcrumb
back to the tasks through the name's segments, each set's a link to the list narrowed to it; the last
segment of the name as the title, with the full name as its tooltip; chips for its kind, for the commit the
server runs (**Published** and its first seven characters) or, while [the draft](#the-draft) changes
any file, the draft's dashed violet chip, "Draft, 2 changed here" or "Draft, unchanged here",
counting the task's own files, and, for a task without a `path` in
`GET /tasks`, for the `unlisted` reason it gives instead: **Files from a mount** for a mounted task,
**In a cases directory** for a task in a directory named `cases`, and **Path too long** for one
whose path an overlay cannot name; and the description, or **No description yet.**, which
[can be edited there](#editing-a-tasks-description). The overview is
one panel of three labelled columns joined by arrows. **Started by** lists the workflows that start
the task, each with its trigger in words, after **Off** or **Broken** when it starts nothing, then
those whose trigger polls it, a workflow that does both among these alone, then **Told about failures** for the failure task, and then the tasks
that call it, as the list's row has them; with none it says **Nothing starts it**, and under the
boxes, for a task that loads, **New workflow** opens a new one that starts the task, as on its
**Workflows** tab, and [**Grant to a task**](#granting-a-task-to-others) adds callers. When one workflow alone starts
the task, the arrow carries its fixed input, cut to its first two fields. **Task** is the task itself.
A task's box, in any column, shows the last segment of its name, and a tool's its full target.
**May call** has one box per binding, in the manifest's order, each with what its target is in the
words of [a workflow's page](#workflows), its alias when that is not the target's last segment, and
the property names its `with` pins; [a control removes it](#removing-a-grant), and under the boxes
[**Grant a tool**](#granting-a-tool) adds more. A binding the
TypeScript code never calls says **Granted, never called** in a dashed amber box instead, unless its
target does not exist, and the heading counts those; with nothing the column says it is granted no
tools. The task's own box adds "changed in draft", dashed in violet, while the draft holds a file of
its. What this task and the tasks that call it bind is read, here and in both pickers, from the
`task.yaml` in the draft as the page has it, not yet stored or on a server without `--overlays` too,
and for a file the draft does not hold from Published's tasks. A
workflow links to the workflows and a task to its page. Past eight boxes a column shows eight and
**Show all** with the count.

The **Code** tab fills the page below the tabs with one of the task's files beside a test panel; each
scrolls on its own. Over the file a bar names it, the task's last segment then its path in the
task's directory, in a select that lists every file of the task in the working state: `task.ts` or
else `task.md`, its implementation, then `task.yaml`, then the others by path, its saved cases
included, but not those of a task in a directory inside its own. The address names the file, as in
`#tasks/<name>/code/cases/late.json`, each segment escaped, and none for the implementation, so the
browser's Back returns to the file before; a file the task does not have is said to be missing. The
tab keeps its file while another tab is in view. Files cannot be added, renamed or deleted one by
one. Beside the name the bar says the version it is, in the words of the workflow page's Code tab;
the file has line numbers and is highlighted by its extension, `.ts`, `.js`, `.json`, `.yaml`, `.yml`
or `.md`, read-only. On a server that keeps a draft, once the draft is
read, the text is the working state's, as the draft has the file or else as Published has it, in an
editor whose changes go into [the draft](#the-draft); its bar says "Published. Editing starts a
draft." without changes, else "Draft, holds this file" or "Draft, does not hold this file", on the
draft's violet, or "Saving to the draft…", or why a write or a revert could not be stored, with
**Try again**, or, before the draft is first read, why it could not be, with **Try again**; and
**Revert task** while the draft holds a file of the task's. When Published's files
cannot be read the tab says why, with **Try again**, over the files the draft holds, which can still
be edited. A task whose `task.yaml` and implementation the draft
deletes is not in the working state, and its page says the draft deletes it, with **Revert task**;
the button is absent while Published's tasks could not be read.
Under it, **Problems** lists what
[`POST /check`](../server/README.md#http-api) finds that is the task's own, a diagnostic belonging to
the task with the longest directory that holds its file, since a task's directory may hold other
tasks. A schema the check could not convert to types, code `untyped`, is a note, which a run does not
need, and so is each binding that the check finds the code never calls, as in "crm/find is granted
but task.ts never calls it.", its target read from the file's text as shown and its alias added, as
in "kv/get as other", where two bindings have one target; every other diagnostic is an error. The
heading reads "No errors.", "No errors, 1 note.", or
how many errors, then notes, and that tests can't run until they are fixed; then each with "Error" or
"Note", the file as the bar names it and its line, and the checker's message. A line of the file
in view that an error names is marked red, and each row links to the file it names and shows its
line. The check is of
the working state: the draft's files as the page has them, changes not yet stored included, sent as
the overlay, and nothing while there are no changes. It is made again a second after typing pauses,
one at a time, the newest wanted going once the one in flight answers. Lines are marked only from
an answer for exactly the text shown; meanwhile the strip's heading says the check is being read,
never "No errors." or a count, over the last answer's rows, and a failed check shows its failure
alone, with **Try again**, or, on a server started without `--overlays`, that Check and
Run work only without changes. While the draft could not be read, the strip says so. The check stops at
the first directory whose task does not load, so for another one the strip shows, as its error, why
the [list of tasks](#the-working-states-tasks) says it does not load, counted once that list is of
the text shown. While the list cannot be read, or a change
not be stored, the error it gave last stands without a heading. A last muted row
counts the errors elsewhere in the workspace, in another task, in no task or in no file, and says
that a test that meets one may be refused. The files, the tools' contracts and the check are read when
the tab is first shown, again when the published commit changes, and when a failed read is tried
again, never on a timer; on a working tree, which has no commit, they are also read again each time
the tab is shown again. The Overview tab shares the contracts and, for a TypeScript task, the check:
whichever tab is shown first reads them for both. A task without a `path` shows why its files are not shown,
as the workflow page does, and is not checked.

The test panel runs the task once as a test run of `POST /runs`, which history records like any
run. A chip beside its title names what a test runs against: the published commit or the working
tree, or, on violet, "against the draft" while the draft has changes. **Input** is a JSON object,
`{}` at first, under a select of where it comes from: **Typed**,
**From run** when the panel was opened from a run, and **From case** with each saved case of the
task that parses. **Calls this run can make** has a row per path
through what the task may call, a called task's own targets nested under it, a task already above
itself on its path drawn once more with "Calls back into a task already above it." and not
followed. At most 300 paths are listed; past them no task is followed, and a sentence under the rows
says that a tool not listed is refused and a task not listed runs. The rows are the
[working state's](#the-working-states-tasks) manifests'. The server sets a
mode per target, so every row of one target shares its select: a task
is **Live**, run, by default or **Mocked**; a tool may also be **Refused**, its default; and a
target the source run or case holds an answer for may also be **Pinned**. A row says
what its mode does, in amber for a live tool that writes, which is any tool whose contract does not
say it only reads; a task that does not load reads "Does not load" in place of its kind, and its row
does not say what running it does; a mocked row takes the answer to give, a JSON object, `{}` at first; a row under
a task that never runs, being answered whatever its input, is "Not reached". The input and mocked answers are kept in the browser per
task; which tools are live is not, so a reload never leaves a write armed. The footer counts the
rows the run reaches in each mode. **Run test**, or Ctrl or ⌘ Enter in the panel, sends the task,
the input, the live tools, an answer for each mocked target and, while the draft has changes, its
files as the page has them; it reads **Run test with 2 live
writes** in red and names the tools that will change real data when any live tool writes. It is
off, its note saying which is being read or could not be, until the contracts are read, the draft
is read with nothing of it pending, and, for a task with a `path`, a check of exactly the text shown
answered. Its note says "Reading the draft.", "Saving the draft.", or, with **Try again**, "The
draft could not be read." or "The draft could not be saved."; a task without a `path`, which is not
checked, waits for the draft alike. It is also off while Problems lists errors of the task's own,
the input or an answer is not a JSON object, or a test is being started.
A refusal shows under it, and so does a start the server did not answer, which says that a run may have started. Each test is a button under **Results**, "Test 1, Succeeded",
the newest selected, the last five kept while the page is loaded; its run is read as the run page
reads it, again every 2 seconds while it runs and the tab is shown. A read that fails stops the
reads, and the selected test shows the failure with **Try again**, which reads again and resumes. A test shows its outcome and the
version it ran, "against the draft" for one that sent the draft's files, why it stopped (the first
call to fail and its error, or the run's error), and its
calls as a tree with each call's mode and output; selecting a call shows its input and output.
When a test ends a toast names the run it was recorded as and the tools it called live.

Opened from a run, the panel removes the tests listed under **Results**, whose runs stay in the
Runs screens, focuses the input, and once the run is read takes its input, pretty printed, and sets
every mode to its default. It records, by target, the input and output of each call below the root that
succeeded with both recorded, in the order the calls' starts stand in the trace, and a mocked
target the run recorded starts with the first answer it recorded; the answer typed for any other
target stays for when it is mocked again, though with no target mocked a reload keeps none. A pinned target is sent what its run recorded: its
first answer for any input when every call was given the same input, else each input's first
answer for a call given that input, two inputs being the same whatever the order of their keys. A
pinned row says what it answers, and the footer counts pinned rows. The rows under a pinned task
are "Not reached" only when it is sent one answer for any input; under a task pinned by input,
which runs for a call with another input, they are set, counted and sent as under a task that
runs. A box over the rows offers to pin at once
the prompt tasks and the tools that only read that recorded an answer and were not pinned since the
run was chosen, whatever their mode, so a write stays refused until it is chosen; each row the run
reaches with a recorded answer, unless pinned, offers its own pin. Until the chosen run is taken
into the panel, while it is read or when it could not be, **Run test** is off and says so, whether
or not anything is pinned, and the box shows a read that failed with **Try again**; a run that
recorded no input, as one that failed before its first call, counts as one. Choosing
**Typed** before then drops the run: nothing is taken from it, **From run** goes, and a target
pinned from an earlier run goes back to its default. Choosing **Typed** after it was taken changes
nothing else; choosing the run again removes the listed tests and takes its input and answers
anew. The source run is held only while the page is loaded, so a reload returns to
typed input. A test's call that was pinned reads **Pinned** in its results.

Choosing a saved case takes its input, pins every target it answers and sets the tools it names in
`live`, by name or as `<prefix>/*`, live, but for one it also answers; every other call goes back to
its default mode. The tests listed under **Results** stay, and a source run goes with its option. A
target's only answer in the case answers any input, as a run's does, and several are sent as the
case has them. A row pinned from a case names no run. Typing in the input turns the select back to
**Typed** and leaves the modes. The panel keeps what it took when the case's file changes or goes,
and the select reads **Typed** once it is gone. Leaving the task's page leaves the case: on return
the input is as it was, and the select and the modes are as after a reload.

Once two tests have started, **Compare** sets two of them side by side, the newest two at first and
again after each new test. It says which input value changed and whether the result did, or how
many calls answered differently with the same input, then lists each input value that differs, told
apart by its path of keys and drawn with the keys joined by dots, and each call either test made,
matched by its path of targets and its position. A test that failed before any call shows its error
in the row its root call would have had, named by the task, as its result words it. A call one test
did not make is "Not called", and a call's row is marked "differs" when the two calls ended
differently, or for a test that failed before any call, when the status or the error differs. A
test still running, or whose run could not be read, is not compared. At most 300 rows are listed.

Under the results **Save test 1 as a case**, or with two tests compared **Save tests 1 and 2 as
cases**, opens a form with a name for each. It offers those that succeeded, since a case can expect
only an output, and is off when none did; it is not there while no draft is read, as on a server
that keeps none, nor for a task without a `path`. A saved case is the one
[`quasit run --save-case`](../client/README.md) makes of the run: the test's input, its output as
what it expects, and an answer on its recorded input for each call a replay answers, so a mock is
saved as the answers it gave and opens as pinned. **Save to draft** writes the cases at once, or
none when a run's trace makes no case, which the form says under that test's name. A file is named
after its case's name in lower case, a hyphen standing for whatever is not a to z or 0 to 9, up to 52
characters, or `case.json` when nothing is left, with "-2", "-3" and so on when the working state has
that file, so a save replaces no case the page has read. A refusal shows in the form, which
stays open, or in a toast once the form is gone, as another test closes it.

The **Test** tab lists the task's saved cases in the working state by file name, each a file of its
`cases/`, and the tab counts them, also at 0. Over the tabs a line says so and what the results are
for: the published commit, the working tree, or the draft while it holds any file. A row has the
case's name over its file, with ", new in draft" when only the draft has the file and ", changed in
draft" when it changes Published's; what it expects,
"Succeeded: " and the output in brief, or "Succeeded" for a case that expects no output; and its last
result, "Not run yet", "Running", "Passed", or "Failed" over what it got: the output in brief, the
run's error and the first call that failed, "Got failed after kv/get failed", or why no run was
judged. **Run** replays the case
as a test run with nothing live, over the draft's files when it holds any, and **Run all 3 cases**
replays those that parse one after another, then says in a toast how many passed; each replay that
starts is recorded as a run. A case that does not parse goes by its file, says "Does not parse" and is skipped. While a case
runs **Run** and **Run all** are off, and they are off too while the draft is unread, being saved or
not stored, in the test panel's words. **Open in test panel**, off for a case that does not parse, removes the
tests listed there and shows the Code tab with the panel opened from the case, its input focused;
**New test in the test panel**, never off, does so with a panel as it first is. Both leave the tab,
also while cases run. Leaving the tab stops the waiting, and no further case starts, but the
server ends the run it began. A result is kept while the page is loaded and reads as not run again
once the case's text, the commit or the draft is no longer what it ran on; a change of another case
in the draft leaves it, unless the server refused the run. With no cases the tab points
to the test panel, or on a server that keeps no draft to the command line, to save one. The cases are read from a commit's files,
the same read the History tab keeps, once until the page shows
[another commit](#the-deployed-commit); on a working tree they are read when the page opens and each
time the tab is shown again after a read that succeeded. When Published's files cannot be read the tab says why, with **Try
again**, and lists no case, also none the draft holds. A task without a `path` shows why its files
are not shown.

The **Runs** tab is the [runs screen's](#runs) filters, without Task, and its table, for the task's
runs. One read of the list serves the tab and its count: it is read again every 3 seconds while
the tab is shown, and once when the page opens on Overview. The tab counts the runs when the list
holds them all and its filters narrow it to the task alone, and shows no count when older runs
follow, since counting those would mean reading them all.

The **Workflows** tab is the [workflows list's](#workflows) table, its switches and **Run once now**
included, for the workflows of the settings document whose task this is; the tab counts them. A
workflow whose trigger only polls the task does not start it, so it is not there; the overview's
**Started by** shows it. With none, the tab says "No workflow starts <short name>", then every
other use of the task: "It is called by" the tasks that call it, by the last segment of their
names, "It is polled by" the workflows that poll it, and "It is told about failures." for the
failure task, or "Nothing uses it yet." when none applies; **New workflow** opens a new one that
starts the task, at `#workflows/new?task=<name>`. A read of the settings that fails shows the
error and **Try again** above what was read before, as the workflows list does.

The **History** tab of a task only the draft has says that the task is not published yet, and every
task's that the history can be shown once the tasks of the deployed commit are read, while they are
not. Any other task's lists, under **Published commits**, the commits that changed the task's
directory from [`GET /history`](../server/README.md#http-api), newest first: each commit's first
seven characters, its subject, and its date ("Today 09:15", "12 Dec", with the year in another year). The newest is selected;
selecting another puts it in the address as `#tasks/<name>/history/<commit>`, so a reload and the
back button keep it, the pages being read until the named commit is found, and a name the history
does not hold selecting the newest. A segment that is not a full object name, 40 lower-case hex
characters, names no commit and reads no page for it, and pages are read on their own for a name only up to 200
commits, four pages, so a link to an older commit opens the newest until **Show older commits** reads the page that holds it. While the server has older commits, **Show older commits** reads
the next 50. Beside the list, how many files the selected commit changed under the task's
directory ("3 files changed"), then one panel per file, the first eight and **Show all** with the
count for the rest, as the overview's columns do. A panel shows the file's path, from the task's
last segment, and "+6 −0", "New file, 30 lines" or "Removed file, 4 lines", then each change with
two lines around it under where it is ("Lines 23–28", "Line 5", "Removed before line 9" or
"Removed at the end of the file"; a removed file's lines have none), its lines marked `+` or `−`
with their numbers in their own file, added lines green and removed ones red, and in each removed
line followed by an added one the words that changed marked more strongly. The last line of a
file without a final newline is followed by a muted "No newline at end of file", as `git diff` words it,
and a carriage return that ends an added or removed line shows as a muted `␍`, so that a change of
line ending never draws two lines that look the same. What a commit changed is the difference
between the task's files at it and at the next older commit of the list, read with
`GET /files?commit=`; the oldest commit of the whole history adds every file, and when the next
older commit is on a page not read yet, that page is read first. Each commit's files are read at
most once until the page shows [another commit](#the-deployed-commit), and an answer for another commit is dropped; each file's
difference is worked out once when the pair of commits is shown, not on each drawing. A file holding a
NUL byte, or either side of it longer than 100,000 characters, shows its path, "New file", "Removed
file" or "Changed", and that it is not shown, instead of its lines; so does, with "Changed" and
"Not shown: too many changes to draw.", a file whose two sides, neither of them empty, need more
than 1,000 line edits. A pair of lines that needs more than 100 word edits, or has a line over
2,000 characters, is drawn without word marks. A commit whose workspace does not load, which `GET /files?commit=`
answers `400`, is named with the server's message, as the commit in view or the one before it that
it is compared with, and with no **Try again**, which could not help. Any other failed read shows
the error and **Try again**. The tab reads only
while it is shown, and nothing is read again on a timer. A server that reads a working tree has no
commits, and a task without a `path` in `GET /tasks` has no directory to follow; the tab says so
instead, for the reason the chip gives, such as "This task comes from a mount, so its files and
history are not shown here."

The task list stays mounted under a page and keeps its **Show** choice; one page is mounted at a time.

#### Editing a task's description

On a server that keeps [a draft](#the-draft), once it was read, a pencil beside the description,
"Edit the description of <task>", shows while the pointer is over the line or the focus is on the
pencil. A task without a `path` and one that does not load have none. It turns the line into the
field **Description** with **Save to draft** and **Cancel**; Enter saves, Escape cancels, and either
way the focus goes back to the pencil. An empty text cannot be saved, as the server refuses a task
without a description: the field says "Enter a description." The field holds one line, so a
description of several lines shows its line breaks as spaces, and a change to it is written so.

Saving reads Published's files, which nothing in the header reads before, and writes the
`task.yaml` the draft holds, or else Published's, into the draft with the new description, in one
request that is never sent again. The toast says "Changed the description of <task> in the draft. It
applies when you publish.", after "Started a draft. " when the draft was clean, or "The description
of <task> is as published again." when the file left the draft; a description the file holds already
is not written, and the field only closes. An editor open on the file shows the new text as it does
any change from outside. A field nobody typed in only closes too, whatever the file holds by then.
The field stays open with its text, says why and leaves nothing to store when the write is refused
or not answered, when anything typed or reverted is not stored yet, and when the draft changed while
the files were read or the file did during the write. Another commit deployed makes the page
anew, and the field goes with it; when that commit still has the task and text was typed that is not
known to be stored, a toast says "The description of <task> was not saved."

Only the description changes in the file: every comment, blank line, quote and line ending elsewhere
stays as it was. The new text is written plain when it reads back as the same text, else in double
quotes; single quotes, and double quotes the old text did not need, are kept where they can be.
Setting the old text back most often gives the same bytes. Where it gives the same value in another
spelling, as after a text that needed double quotes the old one only happened to have, the file
stays in the draft. A `task.yaml` that does not parse, or whose description is anchored, is not
changed, and the field says to edit it in the Code tab.

#### Granting a tool

On a server that keeps [a draft](#the-draft), once it and the files were read, **Grant a tool** under
**May call** opens a picker across the overview; a task without a `path` or that does not load has no
such button. Each other task that loads and each tool the server lists is a card, a tool's saying
whether it **Reads** or **Writes**, under its set: the task sets as a tree, **unsorted** for tasks in
none, the connections, and **Built in** for the server's own tools. A connection that did not answer
says "Not answering". A set in the list at the left narrows the cards to it and its sub-sets, and the
filter to those whose full name, or whose set's name, holds the text. A card is off when its target
is **Already granted**, or, for a task that reaches this one through its bindings, as the server
refuses a binding that leads back: **Would call itself**. Until the tools are read only the tasks are
there; when they could not be, the picker says why, with **Try again**.

Cards are picked in any number and stay picked while the sets and the filter change; one that goes
off meanwhile is no longer picked, also when it is on again. A key-value tool needs a namespace
pinned, which the server's schema of it says by requiring one, so with such a tool picked there is a
**Namespace** field for all of them, at first the last segment of the task's name in lower case,
with a dash for each character a namespace may not have, without the dashes at its start and cut
to 64. While it holds what the server would refuse, blanks around it aside, **Grant in draft** is
off and its title says what a namespace may hold. **Grant in draft**, or "Grant 2 in draft", writes
the `task.yaml` with all of them into the draft at once, as text typed into the file is. The toast
says "Granted <names on the cards> to <task> in the draft. It applies when you publish.", after
"Started a draft. " when the draft was empty, or "The grants of <task> are
as published again." when that gives Published's text again and the file leaves the draft. The new
boxes show at once. Picked tasks whose names end alike are named in full, there and beside the
buttons. **Cancel**, Escape and the button itself close the picker and leave the draft as it was.

A binding's alias is its target's last segment, with a dash for each character an alias may not
have, cut to 64, and with `-2`, `-3` and so on when the task has that alias already or it is
`submit_response`, which prompt tasks reserve. The bindings go after the last one, in block style at
the list's indent, and every other line stays as it was, but for an empty `[]`, which goes; a file
without `tools` gets it at its end. **Grant in draft** is disabled, and its title leads to the Code
tab, where `tools` is in flow style and not empty, and where the file would not read as before with
the bindings added.

#### Granting a task to others

On a server that keeps [a draft](#the-draft), once it was read, **Grant to a task** under **Started
by** opens the same picker over the tasks that may call this one, whose own file it does not write; a
task that does not load has no such button. Opening one of the two pickers closes the other and drops
what was picked in it. The cards are every other task that loads and has a `path`. A task with a
binding to this one is off with **Already calls it**, and one that this task reaches through its
bindings with **Would call itself**.

Published's files are read once a card is picked, and until they are **Grant in draft** is off and
its title says so. It writes the binding into the `task.yaml` of each task picked, as [granting a
tool](#granting-a-tool) does, its alias clear of those that file has, and all of them go into the
draft in one request. When one of the files does not take the binding, nothing is written: the
button is off, and its title names that task and leads to the Code tab; when they could not be read
it says why. The toast says "Granted <task> to <tasks> in the draft. They may call it once you
publish.", after "Started a draft. " when the draft was empty, or, when every file is Published's
again, "The grants of <tasks> are as published again." The callers show under **Started by** at
once.

#### Removing a grant

On a server that keeps [a draft](#the-draft), once it and the files were read, each box under **May
call** has a control that writes the `task.yaml` without that binding into the draft, as text typed
into the file is. Its name, to a screen reader and in the toast, has the alias too, as in "kv/get as
other", where two boxes are named alike. The box goes at once, and the toast says "Removed the grant
for <name on the box> from <task> in the draft. It applies when you publish.", after "Started a
draft. " when the draft was empty, or "The grants of <task> are as published again." when the file
left the draft. A binding the code calls has its control disabled, with the line of the first call
in its title. For a TypeScript task that takes a check of exactly the text shown, so until one has
answered every control is disabled and says the check is being read; when the check fails, or the
server takes no overlay, all can be used, also while a later check is read, since a publish checks
again. A task without a `path` and a file that cannot be read have no controls.

The binding's lines leave the file, with a comment beside it, under it when indented deeper than its
dash, or right above it at the dash's indent; every other line stays as it was. `tools` goes with
the last one. The control is disabled, and its title leads to the Code tab, where `tools` is in flow
style, such as `[{ alias: a, target: b }]`, where two bindings have one alias, and where the rest of
the file would not read as before.

#### Editing a task's limits

Under the overview, the **Limits** panel has a field for each limit in the task's `task.yaml`, as
[the draft](#the-draft) has the file or else as Published has it; a task without a `path` has no
such panel. **Timeout per run**, `timeoutMs`, is always there and empty when the file does not set
it. It shows the time in the largest of `h`, `m`, `s` and `ms` that divides it evenly, and reads a
whole number with one of them, such as `30s`. Every other limit the file sets follows under its key
and holds a whole number; one the file does not set can only be added in the Code tab. A file
can only lower what the server allows, so under a limit above the one in the server's settings the
panel says "The server allows less: 30m.", with the settings' value, in place of the field's hint; the
limit is written all the same. For one the settings leave out it says nothing, since the server does
not tell its default.

Every keystroke that reads as another number goes into the draft as text typed into the file does in
the Code tab, and the file leaves the draft once its text is Published's again. A change that starts a
draft says "Started a draft. Your change to <task> is in it; Published is unchanged." A text that does
not read stays in the field with an error and is not written; the draft then holds what the field last
read as. Clearing a field takes the limit out,
and `limits` with the last one; the field of a limit other than the timeout then goes once the focus
goes to another part of the page, not with the window's. On a server that keeps no draft the fields
are disabled.

Only that limit changes in the file: its number is replaced, a new one gets a line under the last,
or under a new `limits` at the end of the file, and one taken out takes its line, with a comment on
that line. Typing a number into a field just cleared brings the line back with its comment, the number
in plain digits when it is another or was spelled otherwise, as `3e4`; Published's number typed again
then leaves the file changed. A `task.yaml`
that does not parse, or whose `limits` is anything but a block mapping of known limits to whole
numbers, such as `{ timeoutMs: 5000 }` or one with an anchor, shows no fields, and the panel says to
edit it in the Code tab.

Published's files are those the page reads for the task's cases. A working tree has no commit to keep
them by, so on one they are read again, once for this panel and the next, each time the tab is shown.
When they cannot be read, as while any published task does not load, both panels say why, with **Try
again**, over the file where the draft holds it, which can still be edited; what the draft changes in
the contract is not known then, so the next panel has no chip.

#### Editing a task's contract

The **Contract** panel under it has a box for each schema in the same file, **Input** and **Output**,
which shows the YAML of that key without the file's indentation, comments among it, and is empty
when the file does not have the key. A chip tells whether the contract is Published's or changed in the
draft. Two lines say who passes the input and who reads the result: the tasks that call this one, by
name up to eight, or else workflows and tests, and the run.

Every keystroke that leaves a YAML mapping in a box goes into the draft as one in a limit's field
does. An empty box, a text that is no mapping and one that does not parse, whose line is named, stay in
the box with an error and are not written. A schema that breaks a rule of the manifest, such as
`type: strin`, is written: the task no longer loads, and the server's reason stands under the boxes as
under the task's name. While the whole file does not parse, one box, **task.yaml**, holds all of it,
with the line at fault under it, and every keystroke in it is written; once the file parses, the two
boxes take its place as the focus goes to another part of the page. A change made elsewhere shows
in a box at once, unless that holds a text in error. On a server that keeps no draft the boxes are
disabled.

Only that key's YAML changes in the file, a comment after its last line that is indented as the schema
is included. A schema in flow style, such as `{ type: object }`, stays beside its key while it is one
flow mapping, and otherwise moves to the lines below; a key the file does not have goes at its end,
unless the file ends in `...` or is indented as a whole, where it is refused. A text typed back to
Published's gets the bytes it has there. A file that is one flow mapping, or has a key written as
`? input`, shows no boxes, and the panel says to edit it in the Code tab; an edit that would change
another part of the file, or could not be read back, is refused with an error in the box.

## Connections

The connections screen, `#connections`, lists the connections of the live settings by name: the kind (MCP,
HTTP, or the driver's own name), the URL, the secret it sends by name with "Set" or, in amber, "Not set
on the server" or "Cannot be read", its state, how many tools it lists, and the live tasks that call one
of them by their last segment ("Nothing yet" for none).

The tools come from `GET /v2/tools`, which asks each connection as it is called. They are asked for when
the screen or a page of it is opened and once other settings are live or other connections installed, again
after 0.5, 1.5 and 4 seconds while those of one are `unknown`, since the server can use a connection only a
moment after it changed. What was asked for under other settings does not count, so until an answer of now
it is "Checking". A connection is broken, its row tinted and the reason under it, if the settings do not
know its account, if its secret has no value, if the server could not build it (`installation.unbuilt`), if
it told its tools before and does not now, or if nobody could list them. It is "Not ready" where the
server could not read its own settings (`installation.isUnread`), and has no state where its tools could not
be read.

**Add connection** opens a drawer at the window's edge, as does a page's **Edit**: the kind, **Name**,
which cannot be changed once saved, **URL**, **Secret**, a password field that is never filled from the
server, **Header**, and **Account**, whose the secret is. Escape, the close button and **Cancel** close
it, but not while a save goes on, and the focus goes back to what opened it. Leaving the screen, or opening
another connection's page, lets the drawer go, and a save then says in a toast what came of it. What the
page refuses by itself is what was left out, a name that breaks the server's rule, and one that is the
name of another connection's secret, which would be written over.

- A save sends the connection and the secret typed in one request, by `changeEntry` in
  `workflows/change/`. The secret is kept under the name that the connection gives it or else its own.
- Where the connection changed since the drawer opened, nothing is sent, and the drawer shows both versions
  with **Load the server's version**. Where it is by now just what the form makes of it, it is saved. Where
  anything else changed, or the server was started again, the change is looked at anew and sent again as
  another command, but not to a server that was restored or is another one by now.
- The changes of a page are sent one after the other, in the order in which they were asked for, so an
  earlier save does not write its secret over that of a later one. Once nobody knows what came of one, the
  next is sent, and the one before is not sent as another command any more.
- The secret typed stays in its field until it is saved or the drawer is closed or left, so that no later
  save leaves it out unnoticed. It is in no store, log or address, and no table shows it.
- Each refusal stands at its field, the first of which takes the focus, or by the buttons. If nobody knows
  what came of a save, the drawer offers to ask again or to leave it. Once the drawer is left, it is given
  up, with its request, and a toast says that it is not known whether it was saved.

A connection's page, `#connections/<id>`, or its name in place of the ID, has its state as a chip,
**Edit** and **Delete**, its details and its tools: each with whether its server claims that it only reads,
the tasks that call it, and its input and output in brief, three levels deep, eight properties each and 160
characters, each cut marked `…`. A broken one has a panel that says why, offers **Set the secret** where
that helps, names the workflows whose task or source it affects, and has **Check again**. **Delete** is
refused while a live task calls one of its tools. Otherwise it asks first, and removes the connection in
one request with its secret, unless another connection sends that too. One that changed since is not
deleted but asked about again.
