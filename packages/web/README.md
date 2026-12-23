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
page as its sources change and forwards `/runs`, `/files`, `/check`, `/contracts` and `/commit` to
`127.0.0.1:8081`:

```sh
corepack pnpm --filter @quasit/web dev
```

## Runs

The runs view lists the latest 100 runs and refreshes every 3 seconds. A run opens as its call tree,
with each call's target, driver, status, duration and, in a test run, its mode. A run still running
refreshes every 2 seconds. A call shows its input, its output or its failure, its retries and, for
an inference call, its conversation. For a task call of a run that recorded a commit and no overlay,
it shows the task's source at that commit. A succeeded host, connection or inference call can be
added to the test plan as an answer.

## Editor

The editor lists the workspace's task files from `GET /files` and opens each in CodeMirror, with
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

The task of the open file is its directory's path under `tasks/` or `workflows/`, or the `name` its
`task.yaml` gives on a line of its own; the panel lets another name be typed. The page shows every text it receives as text: it builds no markup, link or code
from a task, a run or a message.
