import { TaskPreparer } from "../../../dist/saved/prepare/worker/preparer.js";
import { openSavedChecks } from "../../../dist/saved/check/open.js";
import type { CheckContext } from "../../../dist/saved/check/context.js";
import { openPostgres } from "../../../dist/store/open/postgres.js";

// A server that checks the draft of an installation in one context, and says when it has claimed a check, whose checker
// then never ends. The search path and the context are its arguments. Its database comes by the environment, since others
// on the machine can read the arguments of a process.
const { QUASIT_CHECKING_HOST_DATABASE_URL: url = "" } = process.env;
const [path = "", context = "{}"] = process.argv.slice(2);
const { decide } = await openPostgres(`${url}?options=${encodeURIComponent(`-c search_path=${path}`)}`);
const reads = { query: (text: string, values?: unknown[]) => decide(({ db }) => db.query(text, values)) };
const tasks = new TaskPreparer();
openSavedChecks({
  decide,
  reads,
  rules: {
    mayCheck: () => Promise.resolve(false),
    contextOf: () => Promise.resolve(JSON.parse(context) as CheckContext),
  },
  tasks: {
    prepare: request => tasks.prepare(request),
    check: () => {
      console.log("claimed");
      return new Promise(() => undefined);
    },
  },
  contracts: {
    builtins: () => Promise.reject(new Error("unused")),
    connection: () => Promise.resolve({ state: "unknown" }),
  },
  onFailure: error => {
    console.error(error);
  },
});
