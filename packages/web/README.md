# @quasit/web

The web page that [`quasit serve`](../server/README.md#web-page) serves at `/ui/` on its API port.
It is a client of the server's [HTTP API](../server/README.md#http-api) and holds no engine logic:
every run, check and write is a request to the server, made by a function of
[`@quasit/api`](../api/README.md)'s generated client and sent by the page's one sender, `via` in
`src/api/client.ts`. What it answers has the type generated from the API's document, which the page
neither converts nor checks.

## Build and run

`corepack pnpm run build` at the root builds the page into `dist/page`, where the server finds it.
The editors and the comparison of two texts are scripts of their own there, loaded when they are first shown.
Then [start the server](../server/README.md#run-the-server) with `--api-port 8081` and open
`http://127.0.0.1:8081/ui/`.

To work on the page itself, run the server as above and start Vite's dev server, which reloads the
page as its sources change and forwards `/v2` to `127.0.0.1:8081`:

```sh
corepack pnpm --filter @quasit/web dev
```

## Console

The page is a console: a sidebar and a header on one dark surface, and the screen in view in a
rounded container inset from the window's edge, which scrolls on its own. The sidebar names the
product and lists one link per screen, each with its icon: **Dashboard** (`#dashboard`),
**Notifications** (`#notifications`), **Automations** (`#automations`), **Tasks** (`#tasks`), **Runs**
(`#runs`), **Connections** (`#connections`) and **Settings** (`#settings`). The one in view is marked
as the current page; being links, they also open in a new tab. Notifications carries a count of what
needs attention, the [notifications](#notifications) screen's failed runs and problems, and none when
nothing does. Dashboard is not built yet: it shows its title and says so. **Fold
sidebar**, at the sidebar's foot, folds it to its icons, without the count, and back; the browser's
`localStorage` keeps the choice across a reload. In a window below 768 pixels it is folded whenever the
page is loaded and once a screen was chosen.

No screen scrolls sideways, also not on a phone, unless a name without a hyphen is too long for it. Each is laid out by the width that the sidebar leaves
it: with too little for its columns they stand below each other, and where a table has too little for
its own, the cells of a row follow one another and those that need it name their column. Code scrolls in
its box.

What the page kept there and cannot read back as what it keeps counts as nothing kept.
The [draft's review](#draft-review), at `#draft`, has no entry of its own: the header opens it. Neither has that of
[going back](#going-back), which a task's history opens. Any
other address opens the runs. The runs, the tasks, the automations and the connections stay mounted when another screen is shown, so each keeps what it holds; the notifications, the draft's review and the settings are drawn only while
shown, the notifications' filter being in the address and their runs in what the sidebar's count
reads.
Every request the page sends, a write as much as a read, fails when no whole answer has come in 70
seconds, past the 60 the server gives a check. A write that fails so, or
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
**Planned**, since asking is not available yet. On the right, while something does not work, a
warning button counts the problems ("1 problem", "2 problems") and opens the [notifications](#notifications)
narrowed to them. With no problem it shows nothing.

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

### Fields of JSON

A field that takes JSON is an editor (`src/json/field.tsx`) that helps with what the schema of its value tells: the
names and values that can come next, their descriptions, and a mark at what does not fit. It hands on the text as it
was typed. Only a text that is no JSON is marked as an error. What breaks the schema is marked as a warning, since the
server decides. Not marked, though the server can refuse it, is what breaks a `pattern` or `patternProperties`, as a
slow one would hold up the page, or a `$ref` to another address, as the page follows none, and what a pinned value
lacks. The editor is loaded when a field is first shown. Until then, and if it cannot be loaded, the field is a plain
one. Tab goes to the next control, and Escape leaves the text.

## Saved tasks

`src/saved/` is what screens build on that go by the
[API of saved tasks](../server/README.md#api-of-saved-tasks-and-cases), as all do. Each store
there has `snapshot`, `subscribe` and, for a component, `useSnapshot`, and holds the `value` read last and
the `error` of a later read that failed. While the workspace was never read, each has the error of that.

| Module         | Gives                                                                                |
| -------------- | ------------------------------------------------------------------------------------ |
| `workspace.ts` | `workspace`, the one poll of the page, and `onAnotherHistory`                        |
| `members.ts`   | `draft` and `live` with their tasks whole, and `taskAt` for an address               |
| `settings.ts`  | `settings`, the live ones, and `connectionAt` for an address                         |
| `sets.ts`      | `useSets`, `setNameOf`, and `setFor` for a name, with the edit for a set that is new |
| `history.ts`   | `readHistory` and `readBothVersions`, what changed a task and its versions then      |
| `links.ts`     | `callersOf`, `usersOf` and `reachedFrom`, all by ID                                  |
| `command.ts`   | `saveEdits`, `changeSettings`, `startRun`, and `commandOf` for any other command     |
| `pending.ts`   | `setPending` for what is typed and not saved, `isPending`, `useIsPending`, `flush`   |

- The workspace is read every 5 seconds while the page is visible, every second while the Draft is
  checked, and after each command. An answer replaces another by its `visibleSeq`. One of another
  installation or restore epoch drops all that is shown, but not the versions of tasks that were
  read, which are the same there.
- The Draft is read again with another `draftId`, what is live with another `liveSnapshotId`, and all that
  has names with another `labelSeq`, since everything is shown by the name and the set that it has now. The
  settings are read again with another `liveId` or other connections that could not be built, after each change of them
  by `changeEntry`, and after a refused `changeSettings`, since nothing tells the page that the server was
  started again. What failed, or came too late, is read again with the next poll. A version of a task is read
  once.
- `changeSettings` takes the settings that its author saw. `saveEdits` takes the version that the author
  began from of each member that is edited. If one of these is another by then, the change is refused.
  Whatever an edit leads to, it names by its ID. After a save its answer has the new versions.
- `flush` saves one place after the other, and before each one `draft` shows what was saved until then. If
  the Draft cannot be read, the rest stays typed. A `flush` begun meanwhile waits for the one before. All
  settings that are typed on a page are one place, since one save of them refuses another.
- None of these is a key that makes a screen anew, since each can change while somebody types.

A command is sent under the name of what the user does, such as `publish`. While one of that name is not
settled, another is not sent, and its caller gets nothing. The request is made once and kept, and the same
bytes are sent each time. After no answer, one that is not in the form of the API, `202`, `403`, `410` or
a `5xx` the command is looked up by its receipt and sent again, three times, each time only after the
workspace was read and is of the same installation and restore epoch. Its state is then `unknown`:
the screen says that it is not known whether it was carried out, and offers `askAgain`, or `giveUp`,
which forgets it. Once the workspace could not be read for a time and is read again, `askAgain` is called
by itself. It is never told as failed. The promise of the command settles only once the outcome is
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
page keeps one review while other screens are shown, be it of the Draft or of [going back](#going-back). Coming
back opens another only when the one that is open is of something else, the Draft is another by then or
something typed is not saved. One that does not hold any more stays with the reason
until **Review again** is pressed, and one that was refused for another reason until something typed
is not saved.

The left column has these panels:

- **Publish** names the automations that do something else once this is published, and has the button,
  off with why: until the check has ended, from a check that could not be read until one is, while
  something stands against the changes, and while something is not accepted.
- **Changed tasks** has each task that changes, or of which a case does, by name, with a link to its
  page and the fields that differ, or "New" or "Removed". One that had another name or set when what is
  live was published says so, as in "Called support/triage when the live version was published." That is no
  change, so there is nothing to accept for it. **Drop changes** beside it
  [puts it back](#dropping-changes), and **Bring back** one that the draft deletes.
- **Check** says "Check passed: no errors in" what changes, or how many errors there are, with a line
  for each, for each task that cannot be used and for each automation that could not start any more,
  with why. Nobody can accept one of these. A server that is busy or late is asked again after 1, 3,
  5 and 10 seconds, and then the panel says so with **Check again**; it is never told as a check that
  failed. The review is opened with no cases to run. Where the check finds a fault in saved test cases,
  **Remove these saved test cases…** asks and then removes these from the draft, at most 200 in one request.
  If the review does not hold any more or the draft is another one by then, it removes nothing and says
  so. No other screen has cases. The draft is reviewed again after that.

In the right column **To accept** has a box for each tool that the server could not ask for, with what
its use was checked against instead. A box is ticked once the server has the acceptance, and stays so.
A tool that is live so already has no box: "3 tools of tasks that do not change could not be asked either."
While something else stands against the changes the server takes none, so the boxes are off, as they
are once the review does not hold any more or its check could not be read.
Then each changed task has a panel with the lines that change, one comparison for each field that
differs: the removed lines with "−" above the added ones with "+", and the equal lines further off
folded until they are pressed or **Show all lines** is. The library `@codemirror/merge` makes it, and nothing can be edited in it.
A tool is compared as JSON, with the name and the ID of what it calls. A new task shows its fields whole, and a
removed one those that it had, once it is opened. With more than three such tasks only the first is
open. What is compared are the versions that the examination names and no others. The page reads
them once and keeps them with the review, so a later save changes nothing of what is shown. Where
the draft had another version before one was read, the panel says so and compares nothing.
**Called by** lists the tasks that stay as they are and call one that changes, and the automations that
could not start before either, which keep nobody from publishing.

A review ends: with its time, which the server counts, with a change of the settings, of a secret, of
a connection or its tools, once something else is live, and with a save of something that it rests
on. One with more than a check can read or tell is of no use either, until the Draft is smaller. The
page has the server look at it again when the Draft or what is live is another, and when its
time is over. A rename is none of these: the page reads the new name by itself and shows it. Once it does not hold any more the **Publish** panel says why, with **Review again**.
What is shown stays until then. A later save of anything else leaves it good, and the panel says "The
draft has newer changes, which this review does not have."

**Publish** asks for a message, which starts as "Update <task>" or "Update 2 tasks"; **Publish now** is
off while it is blank, and **Cancel** or Escape goes back. It is sent as the
[command](#saved-tasks) `publish`. Until its outcome is known a modal dialog, which Escape does not
close, holds the page still. The address can still move, as with the browser's Back, and a refusal
then brings the page back to `#draft`.

- Done: a toast names the version, how many tasks it changed and the automations that it is live for, or
  says that another version was published since.
- Refused: the panel says why under **Publish refused**, with **Review again** where only that helps.
- Not known: after the command was looked up and sent again in vain, the dialog says that the server
  did not confirm it, with **Check again** and **Close**. It is never told as refused. After **Close**
  the page asks the server how the review stands, each time that it looks at it. Once that says that it
  was used, the toast tells it as done and the page opens another, also where a second **Publish now**
  was refused for it.

Once the dialog closes, the focus goes to the title, or to the refusal. A button that goes as it is
pressed, such as **Review again**, gives it to the title too.

### Going back

**Make this state live again…** in an opened row of a task's [history](#a-tasks-page) leads to
`#go-back/<activationId>?task=<taskId>`, unless the state is live. All tasks go back to what was live then, and the
test cases with them. The newest row of a task has the button too once another task was published since.

"Go back to version 2" is the same review, but of what was live then. The API tells the number of the live
version alone, so the page counts back from there over the list of what was live. First it names the other tasks that
go back: "This also takes back classify and triage." Then it says that settings, automations and the draft stay, and
that whatever the draft has otherwise goes live with its next publication. For somebody who means
one task, a link leads to its history, where its version can be taken into the draft. What is typed need not be
saved for it.

**Go back** asks and is sent as a publication is, and ends, is refused or is not known as one. While its outcome is not
known no other review is opened. Afterwards the page says "Went back to version 2", and once more that the draft is not
changed, with a link to it. The draft's review is opened anew the next time that it is looked at.

### Dropping changes

**Drop changes** stands at each changed task of the review and on the page of a task that the draft
changes. It puts back what is published of the task and of its saved test cases. A task that was never
published is removed.

**Drop the whole draft…** under the changed tasks does that for all of them, and lists them with their
test cases. The names and the sets stay as they are, since these are live already.

**Delete task…** on the page of a task takes it from the draft with its test cases, and opens the list of
tasks. It goes from what runs with the next publication, and runs that are over stay. What uses a task
that goes is named first: the automations that start or poll it, with "(off)" at one that is switched off,
the tasks that call it in the draft or live, and whether it is told about failures. It can go all the same,
and the review then says what stands against publishing. **Bring back** there undoes it.

What is typed of it is saved first. Then a dialog over the page says what goes, with the lines that
are lost folded under it, and its button how much that is. It goes by the versions that it shows: if one
of them is another by then, nothing is dropped, and it says so and asks again with what there is. What was
typed and cannot be saved is lost too, as it says, and goes only once the server has dropped the rest. The
focus goes to the title of the page, or of the list of tasks if the task is gone.

## Notifications

The notifications screen, `#notifications`, lists under **Needs attention** what needs it: first the
runs of today that failed or were interrupted, are not tests and are not marked as seen, the latest end
first, then the problems. **Show** narrows the list to **Everything**, **Problems** or **Failed runs**, and
the address holds the choice as `#notifications?show=problems` or `?show=failed`. A chip beside the heading
counts the rows listed: "3 need attention" with both kinds, "2 problems" or "1 failed run" with one, or
**All clear**; with no row a sentence says that nothing has failed today and no problem is known, that
none is known, or that no run has failed today.

Today begins at the browser's local midnight, worked out at each read. A run counts by its end, or by when
it was queued if no end is recorded. The runs are read from `GET /v2/runs`, once for each of the two
statuses, back to midnight, to 100 runs or for three requests, as one request looks at a bounded number of
runs. When older ones of today can be missing, a sentence under the rows says so and links to the failed
runs. The list goes by when a run was queued, so one that waited or ran over midnight is found only if it is
on a page that is read.

| Problem      | Listed when                                                                                                                                                                                                                                                               | Opens                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Server       | It holds all runs. The row says why and what ends that, and stays until the server is started again.                                                                                                                                                                      | Nothing                                                                                 |
| Connection   | The live settings tell that it cannot be used. Whether its service answers is not asked.                                                                                                                                                                                  | Its page                                                                                |
| Automation   | It is on, and something blocks it, its source failed the last time or waits for somebody to choose where it goes on, its source found what does not fit its task, or the last time of its schedule was refused today. What is `closed` opens by itself and is no problem. | The connection or the task at fault if the first reason names one, or its Configuration |
| Failure task | It cannot be told of failures that wait. One row for all, with what to repair.                                                                                                                                                                                            | The connections, or the failure task if one is set                                      |

A time of a schedule that was refused started no run, so its row says which time that was and why: what the
run would be given does not fit its task, or something that it needs was not there. It cannot be marked as
seen, and goes with the next time of the schedule or the day. What a source found while something was not
there is offered again by itself, so that is not listed. The server tells the first 20 blockers of an
automation, and the row how many more there are.

What is listed comes from the live settings, `GET /v2/automations/state` and the first page of
`GET /v2/notices`, and the names from the live tasks. The settings and the tasks are read when others are
live. The runs, the states and the notices are read when the page loads, when the screen is opened, and once
a minute, by the poll of the workspace. The states are also read with the next poll once others are live, and
while an automation waits for what can pass by itself. Nothing is read while the page is hidden: what is due then is
read once it is shown. So a failure that could not be told can stay for a minute after what kept it was
repaired. The sidebar's count and the header's
button go by the same reads. Each read that fails is told with **Try again** and keeps what it answered
before: its rows stay listed, as do those of the other reads, but with no row left the panel is not drawn,
since the sentence for nothing to attend to would speak for the read that failed.

A run's row shows its short ID and the task's whole name, how it failed, when it started after the name of
its automation, if it has one, and **Open run** with its short ID. How it failed is told by the list for a run
that was interrupted or stopped. For any other it is read from the run, only for the rows shown and once
while the page is loaded: the call that failed first and its error, or what the run's page says of its end. The
server reads two runs at once for everybody, so they are read one after the other, and one that it is too
busy for is asked for again after a second. Until then the row reads "Reading the run…". Any other failure
ends the round, the rows left say that their run could not be read yet, and the next round begins within
the minute.

**Mark failed runs as seen**, shown with the panel while a failed run needs attention, whatever
**Show** lists, keeps the ID of each of them with its end in the browser's `localStorage`, says how many
it marked, and gives the focus to the title. Such a run is neither listed nor counted again; it stays on the
Runs screens. What one page marks counts on the other pages of the same browser at once, and marking adds
to what they marked. The runs that ended before yesterday are dropped then. What the browser kept and cannot
read back as such IDs counts as nothing kept. The server keeps no such mark, so each browser has its own.

## Runs

The runs screen, `#runs`, only reads: opening a run never runs anything. It goes by the
[API of saved tasks](#saved-tasks). The figures and the chart of a period do not yet, so they are not
on it.

The filters, **Automation** (each automation of the live settings by name), **Task** (each live task),
**Status** and **Started by** (**Anything**, **Not tests**, **Tests only**, **By hand**), are sent
to `GET /v2/runs` as `automation`, `taskId`, `status`, `test` and `origin`; By hand is
`origin=request` with `test=false`. The address `#runs?automation=<id>` sets the Automation filter
alone, and `#runs?status=<status>` the Status filter, one or both; changing a filter leaves that
address. A name or an ID that is not live any more stays among the choices while it is the one
chosen.

**Recent runs, newest first** is a table of each run's status as an icon and a word, its ID as the
first eight characters linking to its page with the full ID as the tooltip, the task's name
linking to its page, who started it, when it got its turn ("Today 09:13:58", "Yesterday …",
"24 Dec 07:00:00", or "Queued today …" for one that has not, or never did, or was cancelled, of which
it is not kept), and how long it took from then ("… so far" while it goes on, a dash for a run of
which its turn or its end has no time). Who
started it is the automation by name, linking to the automations; **Test**; **By hand**, with the automation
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
time. For a run that is not there, or not any more, the page says so and stops asking. The header shows
the short ID and the status, and under it the task, who started it ("started by <automation>", "started
by hand", "a test", "told about a failure"), when, and how long it took. Under the header is what the
status does not tell: that the run was stopped at its time limit, why it did nothing, that it ended or
was stopped before its first call, or that it is not known what became of one of its calls. A run that
failed says there what it had written by then: the requests with a method that writes which the service
answered with 2xx, and the calls of built-in tools that write. Apart from these it names what can have
written: other answers than 4xx to such a request, the tools of connections that do not claim to only
read, and each of these calls that failed once it had its input. What a tool claims is asked when the
page is opened, as the run does not keep it. A test run says there that the test can have answered its calls in place of the tools,
as the API does not tell that of each call. **Open task** opens the task's page. **Start a test from
this run** opens it on **Code** with the [test panel](#the-test-panel) set to the run, and starts
nothing. It is off, with why, where the run does not tell its tasks or its input, and where the draft
has the task no more.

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
what the call targets (a model, a task, a built-in tool or a connection's tool), the full name
of the task or the tool, a chip if it is not known whether the call changed
something, the status word, how long it took, the output in brief or how it failed, and a bar of when
it ran in the run. When a tool answered is not recorded, so its row has no duration. The tree is one
tab stop: Up, Down, Home and End move and select. Under it a line says why the calls are not all that
the run did, if they are not, and a note says why a run that an automation or the server started cannot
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

## Automations

The automations screen, `#automations`, lists the automations of the live settings by their names, from
`GET /v2/settings` with the published tasks, beside the same **Sets** panel as that of the [tasks](#tasks).
The panel lists here only the sets that an automation is in. `#automations?set=<ID>` narrows the list to one
set. Old addresses open the same: `#workflows`, a task's tab `/workflows`, and `#runs?workflow=`. The page
writes none of them.
Without automations a note says so. Each has a row: its switch, its
name linking to its page, its task's name linking to the task, the trigger in words
("polls support/claim-tickets every 60 s", or a schedule's cron expression and time zone), the status and time
of its newest run ("Not yet" without one), and **Run once now** where a schedule starts it. One that
polls says there that it runs only on the items it polls, so nobody can run it without one. A dash
stands for what could not be read, or is not read yet. The newest runs are read again every three
seconds while the screen is shown.

Under the name of an automation that is on and that something blocks stands **Cannot run** with the first
reason. Its page has all reasons, each once and with a link to where it is repaired: the connection or the task
at fault, or else its **Configuration**. The page of one that is switched off says **Cannot be switched on** in
its place. What is `closed` opens by itself and is no reason.

Under what starts an automation on a schedule, and under its name on its page, stands when that is next, in the
browser's time zone: "Next: 13:00" today, "Next: Mon 4 Jan 07:00" later. It is not there while the automation
cannot run or is switched off, or the server holds all runs. That it does, why, and what ends it stand over
the list and on each page then, in the words of the notification.

Both go by the same read as the [notifications](#notifications), and the reasons have the same words there and
in the [draft's review](#draft-review). When that read fails, both screens say so with **Try again**,
and the reasons and next times go if something else went live since.

The switch sends one `switchAutomation` for that automation alone. Before it is switched on, the console
says what it will do and asks. That names the published tasks, so until they are read the switch waits, and
says why in a toast when it is pressed. An automation that changed on the server since it was asked about is not
switched on, and where only something else of the settings changed the switch is sent again.
**Run once now** starts the automation's task with its input, switched on or not. What applies at once
says what came of it in a toast, with the server's reasons where it refuses.
Where the automation is no more as it was shown, the toast of a run names no task and no input. When nobody
can tell what came of a switch or of a run, the question or else the row says so until the user asks again
or leaves it.

A toast stands in the header, so it covers no button of the screen. It closes by itself 8 seconds
after it is shown, on **Dismiss**, or when the next one replaces it and starts the 8 seconds again. It
does not close while the pointer is over it or the keyboard focus is inside it, and gets a fresh 8
seconds once both have left. A screen reader is told each toast once, and the text stays for it after
the toast closes.

An automation's page, `#automations/<id>`, has its name, its switch and **Run once now**. Its tab is part of
the address (`/runs`, `/config` or `/code`).

- **Runs** charts the automation's runs of the last 24 hours per hour, with the day's runs and
  failures under the chart and the time of the failure when there was only one, and lists its runs
  as the runs screen does. The tab's count is the day's runs.
- **Configuration** is its [form](#an-automations-form).
- **Code** shows the source of the published task, read only, which other automations start the same
  task, and **Open task to edit**, which opens the task.

Once the source that an automation polls has changed, it is not asked until somebody chooses where it goes on.
A note above the tabs then says what changed, also of an automation that is switched off:

- **Start anew** has the next poll ask the source as if it were the first. What that gives is up to the
  source, so items that already ran can come again.
- **Go on where it was** is right only if the source as it is now still understands where the one before it
  stopped, which whoever chooses it says with that. It is not offered where the source reads from something
  else now, such as another service or another account.

Each asks first. The choice is about what the page showed when its question was opened. If anything that it
rests on changed since, it is not applied, a toast says so, and the note shows how it is now. Once a choice is
applied, the note goes, and its notification too. The note comes up within some seconds of a change, as it
goes by the same read as the [notifications](#notifications).

### An automation's form

**New automation** opens an empty form at `#automations/new`, or one for the task of `?task=<ID>`; a task that
is not published is named and none is chosen. The form has the name, the set, the published task to start, a schedule
or a published task to poll with its settings and interval, and the fixed input. Settings and input have a
field for each property where the task's schema can be drawn so, and are one JSON text otherwise. A text that
the task requires is marked **Empty** while it is, and can be saved so, as the schema allows it.

- The set is chosen [as for a task](#new-task). A new one is created first, and stays if the automation is then
  refused. A new automation starts in the set of the task it
  is opened for, and in the default set otherwise.
- Whether an automation is on and its overlap the form does not show, and a save keeps them as they are by
  then. A new automation is on. Before a save of one that is on, the form says what it will do and
  asks.
- What was typed for a saved automation stays when its tab or page is left, until it is saved, the server's
  version is loaded, or another automation is typed in. A new one's is dropped with its page. Of an automation
  that is deleted elsewhere it stays to be read, without a save, until **Drop what was typed**.
- What was typed in the fields of a task stays in those fields when the task is published anew, and is saved
  as it was typed. A note offers to drop it for the new fields.
- A save goes as [a connection's](#connections) does, and a conflict, a refusal or a lost answer is told in the
  same way. One that was switched on since the form showed it off is not saved until it is asked for again.
- **Delete** asks first. An automation that changed since is not deleted but asked about again. Its runs and its
  task stay.

## Tasks

The tasks screen goes by the [saved tasks](#saved-tasks).

`#tasks` lists the tasks of the Draft beside a **Sets** panel. Each is in one set, or in the default set,
which the console calls **Default**. A set holds no other set. The panel lists **All tasks**, then the
sets by name, also those that are empty, then **Default**, each with how many
tasks are in it. Choosing one narrows the table, and is part of the address as
`#tasks?set=<ID>`, without an ID for the default set, so the address stays right when the set is renamed.
With the ID of a set that is not there, the list says "No such set". In the list, on its own page and with its files
a task is called by its name alone. The other screens call it `<set>/<name>`. **Show**
narrows further: to the tasks that an automation starts or polls, those that another task calls, or the
unused ones. The task that is told about failures is never unused. Until the automations are read, neither
those that one starts nor the unused ones can be told, and the screen says so.

The table has a row for each task: its name, a link to its page, over its description; its set; its
kind, **TypeScript** or **Prompt**; the live automations that start it, and those that poll it, marked
"(polls)", or **Told about failures**; and the tasks that are granted it. While the Draft differs from
what is live, **Last changed** marks a task that is not live "In draft" and one that is another version
there "Changed in draft".

While the table is narrowed to a set other than **Default**, **Rename set** and, if nothing is in the
set, **Delete set** stand beside its name. **Rename set** opens a [dialog](#renaming) with the name. **Delete
set** asks nothing, since nothing is lost, and then shows all tasks. It is not offered for a set that an
automation or a task that is only live is in, nor until the automations and what is live are read. What came
into the set meanwhile has the server refuse it, which a toast says.

### New task

**New task** asks for a **Name**, a **Set** and a **Kind**. The set starts as the one that the list is
narrowed to. The list to choose from has **Default**, all sets and **New set…**, which asks for a name and
creates the set with the task. The name of a set that is there, whatever the case of letters, stands for that
set, and `default` for **Default**. The dialog saves a task with a
placeholder description, two schemas of an empty object and code that returns one; a prompt names
`openai/gpt-4.1`, since it must name a model. The dialog refuses a name or a set that the server would not
take, such as one with a `/`, the name of another task of the set, whatever the case of letters, and a set
that is gone by now.

The dialog stays open until the server answers, and its fields are off meanwhile. What the server refuses,
such as the name of a task that is only live, is told in it, and what was typed stays. Then the page goes to
the new task's Code tab, or a toast says that the task was created if the dialog was closed before. While it
is not known whether a task was created, no other can be, and the dialog of a second one says so.

### Renaming

**Rename** on a task's page opens a dialog with its **Name** and its **Set**, and one save changes either or
both. The names are refused as in [New task](#new-task), but for the task's own. Both are labels: a new one
holds at once, also for the live version, makes no other Draft and is not reviewed, which the dialog says.
What is typed on the page is not saved with it and stays.

The dialogs of a task and of a set send only what was changed, and a toast tells that alone. They stay open as
that of a new task does. When nobody knows what came of the save, they say so as for
[every command](#saved-tasks). If that is left, the next save sends all that the dialog holds, since the
change may have been made. Once a dialog is closed, a refusal is told in a toast, and what nobody knows
beside the button.

### A task's page

Its address is `#tasks/<task>`, with the ID or the name, and a tab after it: **Overview**, **Code**,
**Runs**, **Automations** or **History**. Any other opens Overview. An open page stays with its task when that is
[renamed](#renaming). The header has **Rename**, **Drop changes** while the draft
[has any](#dropping-changes), **Delete task…**, the kind, whether the Draft changes the task, and the
description with a pencil
to edit it, whose **Cancel** takes back what was typed, also while its save is on its way.

What could not be read, of the Draft, of what is live or of the settings, is said at the top of the list
and of the page, with **Try again**, and what rests on it says that it is not read.

Whatever is typed on the page belongs to one session of edits of the task, `src/draft/session.ts`. It is
saved a second after the typing pauses, one save at a time, and outlives the page until it is saved;
closing the browser's page asks first. What the server refused stays, with why and **Try again**, and is
sent again only then or after another edit. What is typed back to what is saved is not sent, unless
nobody knows what came of a save since. If fields of the same task were changed elsewhere meanwhile, the
page shows the versions of each field that was typed and is another there, and saves nothing until
**Keep mine**, which keeps the fields changed here over the task as it is now, or **Take the current
one**. If the task was deleted, the page says so and offers **Drop what was typed**. After a save of
which nobody knows what came, the page does not guess whose change the Draft then has: it asks, unless
nothing differs. Another task saved elsewhere, another name of this one, or a publication, changes
nothing that is typed.

- **Overview** has three columns. **Started by** lists the automations, the failure settings and the
  tasks that start the task, with **New automation** under them. **May call** has a box for each connection,
  each set of called tasks and the built-in tools, if the task is granted anything of it. A box says how
  much that is, as "12 read, 3 write" once the connection told its tools, and is amber with what is wrong:
  what does not exist, a broken connection, a pinned text that is no JSON, or what the check found. A
  connection or a task that is gone has a box of its own.
- A box opens a **drawer** at the window's edge, and **Add** under the boxes opens it at the sets that have
  none. The connections are asked for their tools each time it opens, by the overview itself while it is not
  known of a grant whether it writes, and never on a timer. It has a tick
  for each tool or task and for each group, **Reads**, **Writes** or **Tasks**; a group's tick is for the
  rows that the filter leaves. A tick goes into the Draft at once. What keeps it from being saved is
  told over the list, as on the page. A task that reaches this one cannot be ticked. What is granted unfolds to its name in the code, its pinned
  values as JSON and the interface that the grant expects. What has a fault stands first, unfolded, under
  **To correct**, and nothing joins or leaves these once something was edited. The tools of a
  connection that did not answer before are shown once it was asked again. A tool granted under two names has two rows.
- A grant of a key-value tool starts with the task's ID as its namespace, which no other task has and a
  rename leaves. A grant leads to its task by ID, so a rename leaves it, and one of a task that is gone is a
  grant of no other.
- Escape and the close button close the drawer, as does another address. The focus goes back to the box, or
  to **Add** if the box is gone. A pinned text that is no JSON stays while the drawer is closed, and nothing
  of the task is saved until it is corrected.
- **Options and limits** and **Contract** have a box of JSON for the driver's options, the limits and the
  two schemas. Each keeps whatever is typed, and a broken text is saved as it is.
- **Code** is the task's one text in an editor, over the **Problems** strip and beside the
  [test panel](#the-test-panel).
- **Runs** and **Automations** are the tables of the [runs](#runs) and the [automations](#automations),
  narrowed to the task.
- **History** lists what was published of the task, the newest first and 50 at a time, with **Show earlier**
  for more. A row has the time, the message, and **Published**, **Went back**, **New** or **Removed**. The one
  that is live says **Live**. A row opens to the lines that it changed of the version before. Both versions are
  read then. The list is read again once something else is live.
- **Make this state live again…** in an opened row leads to the review of [going back](#going-back).
- **Compare with** **Draft** in an opened row shows what the version would change of the draft, with **Take
  into the draft**. That gives the task in the draft the code, texts, limits, schemas and tools of the version,
  and its kind if that was another. The test cases, the name and the set stay, and nothing runs differently until
  it is published. It asks first, as [the drop of changes](#dropping-changes) does, where the draft has changes
  of the task that are not published or is not as it was compared, and shows what is replaced.

What the check of the Draft finds stands at its field, and for the code at its line too, only while it
is of the text that is shown. The strip has the first line of what the compiler says, and **More** shows
the others. The code of a type error stands beside an older finding, from which the server left out what
it quotes. The check that follows a save is of the tasks concerned alone, so the strip of another
one can say that the last check was not of it, and **Check** then checks the whole Draft.

Not on the page for now, and to come back with a later change: a control for each limit;
**Grant to a task**, which grants this one to others; that the code never calls a grant; and
that an automation is broken.

### The test panel

The panel beside the code runs the task once, as the draft has it. Each test is a run with everything
refused that was not allowed. **Run test**, or Ctrl or ⌘ Enter in the panel, saves what is typed, has the
server check the test for the snapshot that the draft then has (`POST /v2/checks/test`), and starts the very
test that was checked (`POST /v2/runs`). If the draft, the input, a mode or whether a live tool writes is
another by then, or the check has ended, it is checked again without a word, at most five times. A tool of a
connection that came to write for real after the press starts nothing: the button, which says so by then, has to
be pressed again. Nothing starts either while something typed in any task is not saved, which the panel names,
or while the draft cannot be read after the save. A start that was not sent yet is given up once the page of
the task is left or the panel is opened from a run. It goes on while another tab of the task is shown.

What is wrong with the test is told under the button for as long as the panel is open, and what the check
finds in the task at **Problems**. Whether the task takes the input, and whether each call can give the
answer it is to get, the server tells as the test is started. What it refuses is told at that field alone, with
the member that is wrong, until the field is edited, and the first one comes into view. The marks that the
editor puts in a text keep nobody from starting. A start is a [command](#saved-tasks), so one of which the
answer was lost is looked up. If nobody can tell whether it was carried out, the panel says that, with **Ask
again** and **Leave it**.

**Input** is a JSON object, `{}` at first. **Calls this run can make** has a row for each target on each path
through what the task may call. The targets of a called task are nested under it, and a task already above
itself is drawn once more and not followed. At most 300 rows are listed, which a sentence under them says. A
mode holds for a target, by its ID, so every row of it shares its select:

- A task is **Live**, which runs it, or **Mocked**.
- A tool is **Refused**, **Live** or **Mocked**, and begins as refused. A live tool of a connection that writes
  is told in amber, and the button turns red with the count of them. Which tools only read comes from
  `GET /v2/tools`, and one that this does not tell counts as one that writes. The server's own tools act on a
  storage of the test alone, which starts empty, so none of them counts as a write.
- A mocked row takes the JSON object to answer. A target for which the run that the panel was opened from has
  an answer can be **Pinned** to it too.

Rows under a task that never runs are "Not reached". Only what is reached is sent, and each target once. The
input and the mocked answers are kept in the browser for each task. Which tools are live is not, so no write
stays armed over a reload.

A prompt task that is reached asks for its model under **Models this run may ask**, with a ceiling of requests
and of tokens: the task's own limits at first, or else 50 requests and 1,000,000 tokens. The consent is for that
version of the task, so an edit asks again, but leaves the ceilings as they are typed. Both are kept only while
the panel is open.

Each test is a button under **Results**, the newest selected and the last five kept while the page is loaded.
It has the status of the run, or that the run is gone or is not read. Its run is read as the [page of a
run](#runs) reads it, and **Stop run** is the same command as there. It shows the calls as a tree, the input
and output of the one selected and whether its effect is not known, a link to the run, if the test failed the
call that failed first or else the code of the run, and which version of the task ran once the draft has
another. How each call was answered is not told, as the API tells it only for a test of a saved case. A toast
tells when a test ends. The results come into view as the test is started.

Opened from a run, the panel removes the tests listed and takes the run's input, with every mode as it
begins. A box over the rows offers to pin at once what the run's prompt tasks and the tools that only read
answered, and each other row offers its own answer. The run tells the target of each call, so its answers are
found after a rename too. What is for no target that the task can call now is named in the box as left out, and
what the run withholds is not offered. A target answers any input alike if the run gave it only one, and else
each input with the first answer to it. A call that failed counts as an input without an answer, which the row
tells. The run is held only while the page is loaded.

Once two tests have started, **Compare** sets two of them side by side, the newest two at first and again after each
new one. It says which input value changed, or how many calls differ with the same input, and whether the result
changed. The table has each input value that differs, by its path, such as `items[0].text`, or `[0]` for a place at
the root. A key that has a dot, a space, a `[` or a `"` is in quotes. Two arrays of the same length are compared place
by place, and arrays of another length, or with more than 20 differences, are shown whole. The table also has each call that either test made, by the
targets down to it and its position among the calls of the same one. What is called is known by its ID, so that a
rename between the tests changes nothing. A row is marked
"differs" if the values or the ends of the two calls are not the same as exact JSON, where `-0` is not `0`. Two outputs
that read alike in brief are shown by the first value that differs. The row of a test's own call also has how the run
ended, which can have been stopped once that call had its end. A call that one test did not make is "Not called".

What a run does not tell is marked "not told" and counts neither as the same nor as another, such as a call that the
rest of a cut run may have. Two failures with the same code are so unless both have the text that a tool reported,
since the server tells no message of an error that a task throws. Two tests that failed before any call are compared by
what stopped the run, and are not told to be the same either. A test is not compared while it goes on, if its run
cannot be read, if it is not known with which tasks it ran, or if what was kept of it does not agree with itself. Its
run is read again while it goes on, and while those tasks could not be read in time. At most 300 rows are listed.

## Connections

The connections screen, `#connections`, lists the connections of the live settings by name: the kind (MCP,
HTTP, or the driver's own name), the URL, the secret it sends by name with "Set" or, in amber, "Not set
on the server" or "Cannot be read", its state, how many tools it lists, and the live tasks that call one
of them by name ("Nothing yet" for none).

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
page refuses by itself is what was left out, a URL that is none, is not of `http` or `https` or has a user,
a query or a fragment, a name that breaks the server's rule, one that another connection or a model provider keeps its secret under, which would be written over, and another account or a URL with another
scheme, host or port than the secret was given for, until the secret is typed again.

- A save sends the connection and the secret typed in one request, by `changeEntry` in
  `automations/change/`. The secret is kept under the name that the connection gives it or else its own.
- Where the connection changed since the drawer opened, nothing is sent, and the drawer shows both versions
  with **Load the server's version**. Where it is by now just what the form makes of it, it is saved. Where
  anything else changed, or the server was started again, the change is looked at anew and sent again as
  another command, but not to a server that was restored or is another one by now.
- The changes of a page are sent one after the other, in the order in which they were asked for, so an
  earlier save does not write its secret over that of a later one. Once nobody knows what came of one, the
  next is sent, and the one before is not sent as another command any more.
- The secret typed stays in its field until it is saved or the drawer is closed or left, so that no later
  save leaves it out unnoticed. It is in no store, log or address, and no table shows it.
- Each refusal stands at its field, the first of which takes the focus, or by the buttons. One because
  of automations that are switched on and would break names them all, as the change is taken once they
  are switched off, and gives the first reason. If nobody knows what came of a save, the drawer offers
  to ask again or to leave it. Once the drawer is left, it is given up, with its request, and a toast
  says that it is not known whether it was saved.

A connection's page, `#connections/<id>`, or its name in place of the ID, has its state as a chip,
**Edit** and **Delete**, its details and its tools: each with whether its server claims that it only reads,
the tasks that call it, and its input and output in brief, three levels deep, eight properties each and 160
characters, each cut marked `…`. A broken one has a panel that says why, offers **Set the secret** where
that helps, names the automations whose task or source it affects, and has **Check again**. **Delete** is
refused while a live task calls one of its tools. Otherwise it asks first, and removes the connection in
one request with its secret, unless something else sends that too. One that changed since is not
deleted but asked about again.

## Settings

The settings screen, `#settings`, has one section so far, **Model providers**. It begins with each provider that the
server can sign in to, by `GET /v2/providers`, which is asked every 3 seconds while the screen is shown. Without a file for
credentials on the server a provider is **Not offered**, and the row says what is missing.

- **Sign in**, or **Sign in again**, asks the provider for a code and shows it with **Copy**, the address to enter it
  at and until when it holds. Only an `https:` address is a link, which opens in a new tab. **Cancel** ends the
  sign-in.
- **Not known** stands where the server cannot tell whether somebody is signed in. If what it stored is damaged,
  the row says that a new sign-in replaces it, and that those of other providers are lost if the whole file is. If the server cannot read the
  file, the row offers no sign-in.
- The answer of a command is shown at once, and stays if the read after it fails.
- A button that goes once it is pressed gives the focus to the line under it at once, which then says what came of it
  or has the code. So a later answer never takes the focus from anywhere else.
- The row says when the sign-in or the sign-out is done, or why the sign-in ended. The reasons are
  the server's fixed words, never a text of the provider.
- The code is kept in the memory of the page that began the sign-in, and in no address or `localStorage`. After a
  reload, and in any other window, the row says that a sign-in is under way and offers **Begin anew**, which ends that
  one. A page tells its own sign-in from another by when the code ends.
- **Sign out** asks first, since each task that uses the provider fails from then on.

Under these are the [providers with a key](../server/README.md#model-providers-with-a-key) of the live settings: the ID,
where it leads, which is the name of one that the server knows or else the address, whose key it is, and **No key** where
its secret has no value, as runs with it fail then. This part is loaded when the settings are first shown.

**Add provider** opens a drawer, and so does a provider. It offers those that the server knows and that are not there yet,
and **Your own**, which has a name, an address and its models too. The name cannot be changed, as tasks use it in the
names of models such as `litellm/team/gpt-x`. A model has 128,000 tokens of context and 16,000 of output and does not
reason unless its line says otherwise.

- The drawer saves as [that of a connection](#connections) does. A new key is kept as `provider-<ID>`, an empty field
  keeps the key, and choosing another provider clears one that was typed. The key is asked for again for another scheme,
  host, port or account. With `http:` the drawer warns that it is sent in the clear.
- **Remove** asks first and names the published tasks that use the provider. Its key goes in the same request, unless
  something else sends it too. A provider that changed since is not removed, and the drawer shows what it is now.
