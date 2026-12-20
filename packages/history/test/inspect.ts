import { filesystemRunStore } from "@quasit/history";

const store = filesystemRunStore();
const summaries = [];
for await (const summary of store.list()) summaries.push(summary);
const traces = await Promise.all(summaries.map(({ runId }) => store.read(runId)));
console.log(JSON.stringify({ summaries, traces }));
