import { expect, it } from "vitest";

import {
  admitted,
  calls,
  deskOf,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  outline,
  patience,
  scriptOf,
  startRun,
} from "../../support/durable/hosted.ts";
import { repository } from "../../support/ref-workspace.js";

const files = scriptOf(
  "jobs/root",
  `const heard: string[] = [];
  const note = (name: string) => () => { heard.push(name); };
  const first = tools.first({}).then(note("first")).then(() => tools.third({})).then(note("third"));
  await Promise.all([first, tools.second({}).then(note("second"))]);
  return { heard };`,
  { first: "desk/first", second: "desk/second", third: "desk/third" },
);

it("calls to a connection made at once are under way together", async () => {
  const stored = await hostedDatabase();
  const desk = await deskOf({ first: "1", second: "2", third: "3" });
  const { connections } = desk;
  const run = await admitted(stored, await repository(files), { connections });
  desk.hold("first");
  const server = await hostedProcess(stored.database, { connections });
  await startRun(server, run);
  await expect.poll(() => calls(desk).toSorted(), patience).toEqual(["first", "second"]);
  const begun = ["0 5", "1 5:5:0:open", "2 5:5:0:enter", "3 5:5:0/0:call", "5 5:5:0/1:call"];
  await expect.poll(() => outline(stored.database, run.id), patience).toEqual(begun);

  desk.release("first");
  await expect(hostedOutput(server, run.id)).resolves.toEqual({ heard: ["first", "second", "third"] });
  const last = ["6 5:5:0/1:result", "7 5:5:0/2:call", "8 5:5:0/2:result", "9 5:5:0:close"];
  expect(await outline(stored.database, run.id)).toEqual([...begun.slice(0, 4), "4 5:5:0/0:result", begun[4], ...last]);
});
