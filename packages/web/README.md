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
other address opens the runs. The runs, the tasks, the workflows and the connections stay mounted when another screen is shown, so each keeps what it holds, some of it only until the page
shows [another commit](#the-deployed-commit); the notifications and the draft's review are drawn only while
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

The header starts with the version the page shows, read from `GET /commit` when the page loads and
[followed](#the-deployed-commit) from then on: **Published** and the first seven characters of the commit the server runs, or **Working
tree** when the server reads a working tree and so runs no commit. While [the draft](#the-draft)
changes any file it shows instead the draft's violet dot, **Draft** and how many files it changes,
"3 changed files", in a dashed violet border, and a dashed violet rule runs along the top of the
screen's container. While a write or a revert of the draft could not be stored, the button shows the
failure mark and, in red, "Change not saved" or "Revert not stored". It opens a menu, **Version**:
Published, with the commit's first seven characters and the day and time it was made, "c41a9e2, 12
Dec, 17:05"; then, on a server that keeps a draft, why a write or a revert could not be stored, with
**Try again**; then, under **Changed in the draft**, a row per task of the working state that owns
changed files, by the rule that decides which task a file belongs to, with "1 file" or "3 files" at
the right, linking to its Code tab; the files no task owns as one **Other files** row; and **Revert all
changes…**. Without changes it says "No changes. Editing a task's code starts a draft." A server
that keeps no draft shows Published alone. The draft is read again each time the menu opens, and
while no tasks could be read it says why, with **Try again**. The menu stays within the window: its rows scroll
and **Revert all changes…** stays under them. Arrow keys, Home and End move between the menu's
links and buttons, a confirm's buttons included, and Escape or a click outside closes it. Beside it,
while the draft changes any file, **Review**, solid violet, opens the
[draft's review](#draft-review). Then comes a box to ask for a change to the code, disabled and marked
**Planned**, since asking is not available yet. On the right, when [`GET /settings`](../server/README.md#settings) lists
problems, a warning button counts them ("1 problem", "2 problems") and opens the
[notifications](#notifications) narrowed to them. With no problem it shows nothing. The count comes
from the settings document, read when the page loads and when the [notifications](#notifications),
the [workflows](#workflows), the [tasks](#tasks), the [runs](#runs), the
[connections](#connections) or the [draft's review](#draft-review) are opened, and when the page
shows [another commit](#the-deployed-commit).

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

The page follows the commit the server runs without a reload. A draft with changes keeps the commit
it was made on through a pull, so reading it does not tell that another was deployed: every read of
the draft is followed by a read of `GET /commit` begun after it, which reads of the draft that end
while one is in flight share. The answer to a write or a revert, which names the commit the draft is
on, is followed by one only when that is not the commit the page shows. The commit is read one read
at a time, so an older answer never replaces a newer one. When it answers another
commit, the page shows that one and reads again all it had read at the old one: the header's
version, the settings document with its problems, and every screen, each made anew, with the tasks,
an open task's files, check and history, and the files kept of each commit. A publish from this page,
one from another window and a pull so all end alike, the last two at the page's next read of the
draft: nothing asks on a timer. A screen made anew drops what it held inside it, such as an open
drawer with a connection's typed secret, a new workflow's form or a list's filters. What the console keeps when another screen is shown
is not a screen's and stays: the draft's texts, and a saved workflow's form with what was typed into
it. An answer with the same commit changes nothing, and so does
a read that fails, which the next read of the draft tries again.

## The draft

On a server that keeps [a draft](../server/README.md#drafts), one started with `--ref` and
`--publish`, the console edits the server's one draft: the changes not yet published, as a git
working tree holds uncommitted changes. There is no switch between Published and the draft: the page
always shows the working state, Published with the draft's changes over it. A draft with no files is
clean, the same as none. A server without a draft answers its routes `404`, or `403`
`publish_off`, and the console's code is then read-only.

The draft is read when the page loads, again when a task's page or the [review](#draft-review) opens
and each time the header's menu opens, except while something typed or reverted is not stored or a
publish or a rebase is in flight, which reads it itself. Answers apply in the order their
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
tab's bar and the header's menu, marks the header's button, and sends nothing more until the next
change or **Try again**, so a server that keeps refusing gets one request for each. After a write
whose answer was lost, **Try again** writes over the version last answered; when the lost write was
applied that is refused with `409`, and the page's texts are written over the draft it then reads. A
read that finds the server keeps no draft any more leaves no draft: no files, nothing to send and
no draft words. While anything typed or reverted is not stored, a pause pending, a write in flight
or a failure standing, closing or reloading the page asks first.

A file belongs to the nearest task of the working state that holds it: Published's tasks, each one
whose `task.yaml` the draft holds, and so each one it adds and each one it deletes, which still owns
its files so that it can be reverted. A task the draft adds inside another is its own, and stays when the other is reverted.

**Revert task**, in a task's Code tab bar while the draft holds a file of the task's own, and on the
page of a task the draft deletes, asks "Revert <task> to Published? Its 1 changed file returns to
the published version. This cannot be undone." with **Revert task** and **Cancel**. It is not offered while Published's
tasks could not be read, as nobody knows then what a revert would leave. For a task only the draft has, which the
revert removes, it asks "Remove <task> from the draft? It is not published, so its 2 files are lost.
This cannot be undone." **Revert all
changes…**, in the header's menu and on the [review](#draft-review), asks "Revert every change? The draft's 3 changed files are
discarded. This cannot be undone." with **Revert all** and **Cancel**. Confirmed, a
revert drops the page's texts it covers, waits for a write in flight to be answered, reads the
draft, takes out of what it read every file of the task, or every file, lays the page's other texts
over it and writes that over the version read, never a deletion of the draft; a file another window
added to the task meanwhile goes too, and after a `409` it reads and writes once more, a second
refusal being a failure. Only once it is stored does the toast say "Reverted <task> to Published.",
"Removed <task> from the draft." or "Reverted all changes." A revert that could not be stored stays pending, is shown as reverted,
and says so in the header, the menu and the Code tab's bar with **Try again**, which reads and
writes it again with the texts typed meanwhile. A write in flight when a revert is confirmed may
already have stored a file the revert covers, which the revert then takes out; refused with a `409`,
it is written again without the text typed into that file. Nothing typed into the files the revert
covers before it is confirmed is sent after it, and text typed while it runs, the same text
included, is written as soon as it is answered. The editor then shows Published's text, its history
dropped, so Undo does not bring the change back. After **Cancel**, focus goes back to the button
that asked; once a confirmed **Revert task** button is gone, to the editor, else to the tab in view,
and once the review's **Revert all** is, to its title.

## Saved tasks

`src/saved/` is what screens build on that go by the
[API of saved tasks](../server/README.md#api-of-saved-tasks-and-cases) in place of the workspace's
files. No screen does yet. Each store there has `snapshot`, `subscribe` and, for a component,
`useSnapshot`, and holds the `value` read last and the `error` of a later read that failed. While the
workspace was never read, each has the error of that.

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

`#draft` shows what publishing [the draft](#the-draft) would change, and publishes it. A server that
keeps no draft answers the address with the runs. Under the title it says what the draft is on and
in, "On top of Published c41a9e2 · 3 changed files in route, triage": the tasks that own the changed
files, by the last segment of their names, then the directories, by theirs, of files no listed task
owns. Without changes it says "No changed files. Published c41a9e2 is what runs." and **Nothing to
publish**.

A publish writes the draft's files over the deployed commit, so each difference is between the
deployed commit's text, from `GET /files?commit=`, and the draft's, whatever commit the draft was
made on. The right column has one panel per changed file, drawn and bounded as the
[History](#tasks) tab draws a file's, all of them at once, under "Showing all 3 files." or "Showing 1
file." **Changed files** lists the files with how
much each changes; choosing one narrows the differences to it, and choosing it again shows all.

**Check** sends the draft's files to `POST /check` through the checker the Code tab uses, when the
screen is shown and once typing pauses when the files change, one check at a time. It says "Check
passed: no errors in" what the changes are in, or how many errors it found, with a line for each. A
check without errors that still did not pass, for a schema it could not type, says "The check did not
pass" and lists its notes, since a publish is refused for those too. On a server started without
`--overlays` it says so, and that publishing checks the draft all the same. While a publish refused
by the check stands, the panel shows that check.

**Cases** lists the [saved cases](../catalog/README.md#case-files) of each task that owns a changed
file, as the draft has them, over the files read for the differences. Each row says "Not run",
"Running", "Passed" or "Failed", with what a failed one got, and "new in this draft" or "changed in
this draft" when the draft holds the case's file. One that does not parse is listed by its file name,
never run and not counted. **Run cases on this draft** replays them one at a time, with nothing live,
and a toast counts how many passed; leaving the review stops waiting for them. It is off while they
run or none can and, with why, while anything of the draft is not stored. The **Test** tab of a
[task's page](#tasks) shares the results, and says when one no longer stands. While one is a failure
**Publish**'s panel says "Some cases fail on this draft.", which keeps nobody from publishing.

**Publish**'s panel names the workflows of the settings document whose task, or a task it reaches
through bindings, owns a changed file, switched off or not; a workflow that only polls such a task is
not named. While a task does not load, or the draft deletes one that did not, what it binds is not
known, so the panel says that the workflows are not named. While no tasks could be read, as when the
deployed commit's `mounts.yaml` is broken, the panel says why too, with **Try again**, and files are
counted in their directories. The
server answers no files of a deployed commit that does not load, one broken task being enough, so
the changed files are then listed without how much each changes, and why stands in place of the
differences; the rest works, so that a draft that repairs such a commit can be published here.
**Publish** is off, with why, while anything of the draft is not stored. It asks for a
commit message, which starts as "Update <task>", "Update 2 tasks" or, when no listed task owns the
files, "Update 2 files"; **Publish now** is off while it is blank, and **Cancel** or Escape goes back.

**Publish now** sends `POST /draft/publish` with the draft's version at that click and the message,
reading nothing first. From the click until the page has read what came of it, a modal dialog, which
Escape does not close, holds the page still: nothing can be typed or clicked, so the draft cannot
change in this window meanwhile. The address can still move, as with the browser's Back, and the
outcome then brings the page back to `#draft`.

- A commit in the answer: once the draft and the deployed commit are read, the toast names the
  commit, how many files it holds and the workflows it is live for, or, when the page then shows
  another commit, that one was deployed since.
- An answer below 500: this request published nothing. The page reads the deployed commit when the
  draft was `stale`, then the draft. A browser sends a request again when its connection dropped,
  and the answer is then the second one's, so when the draft's `published` records the version sent,
  it was published and is shown as in the first case. Otherwise the panel says why under **Publish
  refused**. The refusal is about the version that was sent and the commit the page showed, for
  `stale` the one it then read: when either is another by then, the panel says that instead, and
  nothing of the refusal or its check. It stays until the next **Publish now**, a rebase, another
  version of the draft or another deployed commit; a read that fails leaves it. While a change of
  the draft is not stored it is not shown. On a server that keeps no draft any more the dialog
  closes and no panel is shown.
- No answer, or a `5xx`: the publish may have happened, or still be running. The page reads the
  draft, whose `published` records the last version published and its commit. When that is the version
  sent, it was published. When the draft is still at that version, the dialog says that it is not
  published so far, with **Check again**, which reads and judges again, and **Close**. Otherwise the
  draft cannot tell, and the dialog says so, with **Close** alone; the task's History lists what was
  published. On a server that keeps no draft any more the dialog closes without an outcome, and the
  toast says that it is not known whether the draft was published.

While one of these reads fails, the dialog stays, saying what could not be read and why, with **Try
again** alone, off while it reads. The read of the commit that follows every read of the draft is
not one of them: when it fails, the page keeps the commit it shows.

`published` is the only evidence of a publish the page got no answer for, or one refused that an
earlier sending may have made: it compares no files, commits or times to guess at one. That has
limits:

- It proves only the last publish. Another one since hides whether this one was made.
- A server whose store failed as the publish finished records none: the draft then still holds its
  files though they are live, and is said not to be published so far. The same is said when the
  store failed after the branch moved; that commit is not live until a pull deploys it.
- Two windows that publish the same version cannot tell whose request made the commit, so each may
  report it as its own.
- A server with `--memory` starts its versions again when it restarts, so a version from before can
  name another draft after: a publish from a page left open through the restart can then be shown
  as published when another draft at that version was.

When Published changed a file of the draft since the draft was started, the publish is refused as
stale. The refusal names the files, once the page has read the deployed commit, and offers **Rebase
on the latest commit**. The server merges nothing and neither does the page: a rebase
writes the draft's files as they are, with `PUT /draft`, on the commit the page shows, under the same
dialog and with the same reads after it. It accepts that a publish replaces Published's newer text of those files with the draft's.
When the changed tasks have cases, the toast after it asks to run them again before publishing.
Refused because the draft or Published changed again, or because the server is busy, it says so under
**Rebase refused** and can be tried again; not answered, it says that nothing confirmed it, under
**Rebase not confirmed**.

Once the dialog closes, focus goes to the title after a publish or **Close**, to the refusal, or to
**Publish** after a rebase, or nowhere when the draft has no changes left to publish.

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
completed." when the run page would show its write banner. Until then the row reads "Reading the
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

The runs screen, `#runs`, only reads: opening a run never runs anything. It has three parts.

**Runs in** a period, chosen from **Last hour**, **24 hours** (the default), **7 days** and **30 days**,
reads [`GET /runs/stats`](../server/README.md#http-api) for the period, narrowed as the table is
except by status. Four tiles show the runs, with how the count compares with the period before
("Up 3% on …", "Down …", "Same as …", or "None in …" when the period before had none); the failed
runs as a share ("Under 0.1% of runs", or "No failures"); the runs running now, with how long the
oldest has run, or "Nothing running"; and the median duration with the slowest 5%. **Show failed**
and **Show running** set the Status filter and clear the Workflow filter. Under the tiles a chart has
one bar per slice the server answers, as tall as its runs against the busiest slice, the failed
part striped and stacked on top and at least 8 pixels high when there is one. The slices count
only runs and failures, so the runs that did not fail are one part: green, **Succeeded**, when the
period's counts by status show that they all succeeded, else grey, **Not failed**, and the line
under the chart then says how many succeeded and how many are other; each bar's tooltip
names its slice, and the axis labels every third time of the last hour, every third hour of 24
hours, every day of 7 days and every fifth date of 30 days, all in the browser's time zone. With no
run at all the panel says that counts appear once something runs.

The filters, **Workflow** (each workflow of the settings document by name), **Task**, **Status** and
**Started by** (**Anything**, **Not tests**, **Tests only**, **By hand**), are sent to `GET /runs` as
`workflow`, `task`, `status`, `test` and `origin`; By hand is `origin=request` with `test=false`. The
address `#runs?workflow=<id>` sets the Workflow filter alone, and `#runs?status=<status>` the Status
filter, one or both; changing a filter leaves that address.

**Recent runs, newest first** is a table of each run's status as an icon and a word, its ID as the
first eight characters linking to its page with the full ID as the tooltip, the task's last segment
linking to its page, who started it, when ("Today 09:13:58", "Yesterday …", "24 Dec 07:00:00"), how
long it took ("… so far" while it runs, a dash for a run that ended without recording when), and the
version it ran: the commit's first seven characters, **Draft** for a test run under an overlay, or a
dash. Who started it is the workflow by name, linking to the workflows; **Test**; **By hand**, with
the workflow when one is named; or for the server's failure task **Failure of** the run it reports,
linking to that run, or **Told about a failure**. A failed run's row is tinted. With no run to show
the table reads **No runs match these filters**. The list shows the newest 50 runs, and
**Show older runs**, while the server has older ones, 50 more, up to 500; past those a line says to
narrow the filters to see older runs. Every read of the list is one `GET /runs` with a `limit` of as
many rows as it shows, so the list is always one answer of the server, and changing a filter shows
50 again. The figures and the list are read again every 3 seconds while the screen is shown. An
answer read for other filters, or for another number of rows, is dropped. The list stays mounted under a run's page, so it keeps its filters and period.

A run's page is `#runs/<runId>`, with the selected call as `#runs/<runId>/<invocationId>`, so a
reload and the browser's back and forward keep it; without a call the root is selected. A run still
running is read again every 2 seconds. The header shows the short ID and the status, and under it
the task, who started it ("started by <workflow>", "started by hand", "a test", "told about the
failure of <run>"), when, how long it took, and the commit or "a draft". A run that ended with an
error before its first call says so under the header with the error's code, the only part of it
the trace keeps. **Open task** opens the
task's page. **Start a test from this run** opens the task's Code tab with the run in its test
panel, as [the panel](#tasks) takes one, and a toast says that nothing has run; it is disabled, its tooltip
saying why, while the [working state](#the-working-states-tasks) has no such task or the task does
not load. **Run again** posts the root's input to `POST /runs` for the same task and opens the
new run if the run's page is still in view when the answer comes; it is enabled only for a run a
person started by hand, not a test, whose input the trace recorded whole, and disabled while its
request is in flight, also after leaving the run's page and opening it again, so one press starts one run. With no answer from the
server it says that a run may have started, to look for in Runs, and is enabled again. When the run failed after a write had completed, a banner says so and names each
tool that wrote, since the failure did not undo it.

**Calls, in the order they ran** is a tree of the calls nested by caller: each row shows the status,
what the call targets (a model, a task, a built-in tool or a connection's tool), the name (a task by
its last segment, a tool by its full name), a **write** chip for a write, the status word, how long it
took, the output in brief or how it failed, and a bar of when it ran in the run. A call to a built-in
or connection tool is a write unless its start declares it read-only; a call a test answered from a
pin or a mock wrote nothing. The tree is one tab stop: Up, Down, Home and End move and select. Under
it a note says why a run that a workflow or the server started cannot be run again.

The selected call's panel shows its name and status, how it failed, and for a write whether it
completed; its **Input** and **Output** as JSON, with each value the capture policy hid marked **redacted** in its
place, a recorded `null` as `null`, "Nothing was recorded." for a value not recorded, and a value
nested more than 100 levels deep cut there and marked; **Timing**, when it started into the run and how long
it took, with each time the model was asked again and why; for an inference call the **Tokens** it
reported (new input, cached input read and written, reasoning, the answer without its reasoning, and
the total), marked incomplete when the call reported only part of them; and **Code that ran**: for a task its implementation at the run's commit from
`GET /runs/<runId>/source/<task>`, or a line saying the code of this run was not kept, and for a tool
its kind, whether it reads or writes, and the shapes of the input and output it recorded. After these
come, when there is one, the time it waited for a slot, its mode in a test run, its conversation, and
a warning that the end of the trace may be missing when the run store reports a partial write.

## Workflows

The workflows screen, `#workflows`, lists the workflows of the server's
[settings document](../server/README.md#settings) beside **Folders**: **All workflows**, then each
folder in use as a tree with its count and a tile coloured by its top folder's name, and
**unsorted** for the workflows filed in none. A folder opens at `#workflows?folder=<folder>` and
narrows the table to the workflows in it and in the folders under it. **New workflow** opens a new
one filed in the folder in view. With no workflow to show, a note says so and offers one.

The table has a row per workflow in the document's order: its switch, its name linking to its page,
the task's last segment linking to the task, the trigger in words ("polls claim-tickets every 60 s",
or a schedule's cron expression and time zone, UTC when it names none), its newest run's status and
time from `GET /runs?workflow=<id>&limit=1` ("Not yet" without one), when it next runs, and **Run
once now**. A workflow switched on with a problem in the settings answer is broken, with the
problem's message under its name. Next run reads "Off" for a workflow switched off, "Blocked" for a
broken one, else the next time `GET /workflows/state` gives ("in 42 s", "in 12 min", "17:40", "07:00
tomorrow", "30 Dec 07:00"), or a dash. The state and the newest runs are read again every three
seconds while the screen is shown.

What applies at once says what came of it in a toast at the foot of the screen, which closes by
itself 8 seconds after it is shown, on **Dismiss**, or when the next one replaces it and starts the 8
seconds again. It does not close while the pointer is over it or the keyboard focus is inside it,
and gets a fresh 8 seconds once both have left. A screen reader is told each toast once, and the
text stays for it after the toast closes. A switch writes the whole document with only that workflow's `enabled`
changed; a `409` `conflict` reads the document again and says the switch was not applied. A switch,
a save or a delete the server does not answer reads the document again before anything is enabled,
and says that the server did not answer and the settings were read again, so the page shows what
the server holds, or, when that read fails too, that they could not be read again and why. **Run once now** sends `POST /workflows/<id>/run` and says whether a run started,
with its short ID, whether a poll returned nothing so that none started, whether the workflow's run
is still going, or why the server refused; with no answer, that a run may have started, to look for
in Runs. It is disabled for a broken workflow, with the problem's message as its
tooltip; a workflow switched off can be run once.

A workflow's page, `#workflows/<id>`, has its folders as a breadcrumb, its switch, a **Broken** chip
and the problem's message when it is broken, and **Run once now**. Its tab is part of the address
(`/runs`, `/config` or `/code`). Under the tabs the overview shows in three columns what starts it,
the task it polls, which opens that task, or its schedule, which opens the Configuration tab; the
task it starts, with its fixed input on the arrow; and what that task may call, one box per target:
a task as a prompt task or a task, a tool as reading or writing through its connection or built in.
A tool writes unless [`GET /contracts`](../server/README.md#http-api) says it only reads; its box is
amber and broken when its connection did not answer or has a problem. A tool its connection listed
with a contract that cannot be compiled, named in `unusable`, cannot be used, a tool of a connection
with a problem that did not list it is broken, and any other target that is neither a task nor a
tool of a connection that answered does not exist.

- **Runs** charts the workflow's runs of the last 24 hours per hour, with the day's runs and
  failures under the chart and the time of the failure when there was only one, and lists its runs
  as the runs screen does. The tab's count is the day's runs.
- **Configuration** is the workflow's form: **Name**; **Folder**; **Task it starts**, among the
  tasks whose input declares `items`; **Trigger**, **On a schedule** with a cron expression and a
  time zone, or **Poll a task on an interval** with a task whose output declares `items` as an array
  and how often; **Poll settings**, when the polled task declares settings of its own; and **Fixed
  input**, one field per property of the task's input but `items`; the input typed for a task comes
  back when that task is chosen again. A property is a text, a number,
  a checkbox, or a select of an enum's own members only when that control can hold every value its
  schema allows; any other property is a JSON text of its stored value, and the whole fixed input or
  poll settings are one JSON text when their schema cannot be drawn as fields, allows properties it
  does not name (as one without `additionalProperties: false` does), they hold a property
  no field shows, or the server lists no such task. Only what is drawn is checked and written. Once
  the input or the settings are edited, or written for a new workflow, task or polled task, a
  required checkbox or text is written as it shows, `false` or empty. The browser refuses only an
  empty name, a name with white space at either end, JSON that does not parse, holds a number too
  large for JSON or is nested too deep to read, and a whole fixed input or poll settings that are not a JSON object. **Save, applies now** writes the stored workflow with what was edited: every
  value nobody edited, the fields the form does not show included, is written back exactly as
  stored, and what the form does not edit, such as whether the workflow is on, is taken from the
  workflow as stored when it is saved. The form is disabled while the settings are read or written, also when the tab is left and opened again, and while a refused write waits to be sent again. A refusal goes under the field its JSON path names, which takes the focus, or by the
  buttons when no field holds it. A `409` `conflict` reads the document again and saves once more
  when what the form edits of the workflow did not change; when it did, or was deleted, nothing is written and the
  form says so, keeping what was typed, with **Load the server’s version** to start again from the
  stored workflow. After a save the server did not answer, the form stands on the settings read
  again: when they hold what was saved, it shows the stored workflow with nothing left to save, and
  otherwise it keeps what was typed, to be saved again. When that read fails too, the form says so.
  A new workflow is sent with an ID the page gives it, and counts as saved only when the settings
  read again hold that ID; a page served over plain HTTP from another machine cannot
  make one, so there the server gives the ID and a new workflow it did not answer for keeps what was
  typed; if it was stored after all, saving it again is refused for its name. **Duplicate** opens a copy at `#workflows/new?copy=<id>`, and **Delete** asks first.
- **Code** shows the task's `task.ts`, or its `task.md`, read only, with the commit it was read at,
  which other workflows start the same task, and **Open task to edit**, which opens the task. For a
  task without a `path` it says why instead, in the History tab's words.

`#workflows/new` is a workflow not saved yet, with only its Configuration tab: `?folder=` files it
and `?task=` makes it start that task, named after it and, without a folder, filed in the task's
set, or in the first eight parts of a longer one, all a folder may have; otherwise it starts the
first task it can, on a daily schedule. The focus goes to **Name** as the page opens,
once the form can be typed in, unless the person has moved it to another control by then. **Create
workflow, applies now** saves it switched on and opens its page.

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

The task list, a task's page with its test panel, the header's menu and the
[draft's review](#draft-review) show the tasks as [the draft](#the-draft) has them: with files in the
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

The connections screen, `#connections`, lists the connections of the
[settings document](../server/README.md#settings) in its order: the name linking to its page, the
kind (MCP, HTTP, or the driver's own name), the URL, the [secret](../server/README.md#secrets) it
sends by name with "Set" or, in amber, "Not set on the server" or "Cannot be read" by
[`GET /secrets`](../server/README.md#http-api), its state, how many tools it lists, and the tasks of
`GET /tasks` that bind one of its tools by their last segment ("Nothing yet" for none). A connection
is broken, its row tinted, with the reason under it: by the problem the settings answer lists under
its entry ("Secret is not set", "Secret cannot be read", "Secret store is off", "Name taken by a
mount", "Name taken by a task", or the problem's message), or "Not answering" when
[`GET /contracts`](../server/README.md#http-api) names it in `unreachable`. While the contracts are
read every connection without a problem is "Checking". A namespace is the name followed by `/`, so
`tickets` does not count the tools of `tickets-api`. The settings, the secrets, the contracts and the
tasks are read when the screen or a connection's page is opened, after each save that stored
something or whose end is not known, and after each delete that was sent, whether or not the server
refused it; a save refused after a `409`, which read the settings again, reads the other three
again; never on a timer.

**Add connection** opens a drawer at the window's edge, as does a page's **Edit**: the kind, MCP or
HTTP; **Name**, which cannot be changed once saved; **URL**, written as the MCP server's `url` or
the API's `baseUrl`; **Secret**, a password field that is never filled from the server; and
**Header**, the request header that carries it, `Authorization` unless changed. Escape, the close
button and **Cancel** close it, but not while a save is in flight, and the focus goes back to what
opened it. Leaving the screen, or opening another connection's page, lets the drawer go, so coming
back opens none; a save still in flight then says in a toast what came of it: saved, not saved, or
not known. The browser refuses an empty name, one with anything but letters, digits, hyphens and
underscores, an empty URL, a secret typed without a header, and, for a secret kept under the
connection's own name, a name longer than 64 characters or one that another entry of the document
names as its secret, whether or not the server holds it. Everything else is the server's, under the
field its JSON path names or by the buttons.

A save is one `PUT /settings` that carries the secret typed in its `secrets`, under the name the
connection's entry gives it or else its own, so that the server stores the entry and its secret
together or neither; no save sends `PUT /secrets/<name>`. Before it writes, the save compares the
document's entry of that name with the one the form was opened on, and writes nothing unless it is
that very entry, or none for a new connection: a new connection's name taken, or the connection
edited changed or deleted since, is said by the drawer, telling to close the form and open it again
for a changed one, even when the entry there equals the one the form would write, since the page
cannot tell who wrote it. The browser's checks then run on that document. A `409` `conflict` reads
the document again and writes once more after the same comparison and checks; a second says the
settings changed again. A write the server did not answer is never followed by another: the save
reads the document again and counts as saved when no secret was typed and that document holds the
entry as written. Otherwise, a secret typed, the entry not there as written, or the document not
read, whether the connection was saved is not known, since only an answer says the secret is set;
neither is it known after a `5xx` answer, which the database may still apply:
the drawer says so by its buttons and to close the form, look at the connection and set its secret
again if it does not work, turns **Save** off until it is closed, and clears the field; with the
drawer gone the toast says that whether it was saved is not known. A save that was refused can be
saved again, which sends the whole write again over the document then held. An edit that changes
only the secret writes the document as held with it, and one that changes nothing writes nothing. A
refused secret is said under **Secret** in the page's own words: "The server refused the value: it
must be visible ASCII characters and spaces between them." for a refusal at `/secrets`, and the
field's own sentence when the secret store is off. The server's message is shown only for its own
refusal of the document, a `400` `invalid`, which names a path and a rule and quotes no value; any
other refused write is said by its status and code. A read of the settings that fails says why, as
it does on every screen. No save deletes a secret. The secret's value
stays in the field until the save ends saved or not known, then is cleared, and goes nowhere but its
request: no toast, error, address or storage holds it. With the server's secret store off the field
is disabled with the server's words, and a connection without a secret can still be added; saving
does not wait for `GET /secrets`. A connection whose secret other connections name too says under
the field, the store off or not, "Shared with" them, "a new value applies to each". An added
connection opens the list with a toast, and a second one once its tools are listed says how many, or
that it did not answer.

A connection's page, `#connections/<name>`, has its state as a chip, **Edit** and **Delete**, the
**Details** (kind, URL, secret and when it was set, header, the tasks that bind it) and its
**Tools**, each with whether it reads or writes, a tool counting as one that writes unless its
contract says it only reads, the tasks granted it, and its input and output in brief, such as `{
query: string; limit?: integer }`, at most three levels deep, eight properties of an object and 160
characters, each cut marked `…`. A broken connection has a panel that says why by cause, offers
**Set the secret** when its secret is not set or cannot be read, names the workflows whose tasks
reach its tools directly or through other tasks, and **Check again**, which reads it all again and
says in a toast what came of it, or that it could not check the connection, naming which of the
contracts, the settings, the secrets and the tasks could not be read. **Delete** asks nothing until
`GET /tasks` has answered, saying "Reading the tasks…", and when that read failed says that it is
not known whether a task uses the connection, with **Try again**. It is refused while a published
task binds one of its tools, naming them; otherwise it asks first, writes the document without the
connection, and then, in a second request, deletes its secret unless another connection names it; a
secret another window gives a second connection between the two requests is deleted too, and that
connection is broken until its secret is typed again. A name the document does not hold says
"Connection not found" and links back.
