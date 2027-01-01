import { expect, it } from "vitest";

import { admittedAsking, askingProcess, charged, look, submit } from "../../support/durable/asking-models.ts";
import type { Cut } from "../../support/durable/cutting.ts";
import { calls, deskOf, hostedDatabase, outline, patience, startRun } from "../../support/durable/hosted.ts";
import { storedRows } from "../../support/durable/killed.ts";
import { modelServer, type Reply, tokens } from "../../support/durable/model-server.ts";
import { interruptions } from "../../support/durable/recorded.ts";

const whole = ["0 5", "1 5:5:0:open", "2 5:5:0:enter", "3 5:5:0/0:ask", "4 5:5:0/0:answer"];
const unanswered = { reason: "unanswered_call", position: 3, path: "0/0", count: 1 };

it.each<{ when: string; reply: Reply; cut: Cut; saved: number; sent: number; spent: unknown[]; mark: object }>([
  {
    ...{ when: "once it has recorded a request and sent nothing", reply: look, cut: { after: 3 } },
    ...{ saved: 4, sent: 0, spent: [], mark: unanswered },
  },
  {
    ...{ when: "while an answer arrives", reply: "stays open", cut: {} },
    ...{ saved: 4, sent: 1, spent: [["0 0", null]], mark: unanswered },
  },
  {
    ...{ when: "once it has stored an answer", reply: look, cut: { after: 4 } },
    ...{ saved: 5, sent: 1, spent: [["0 0", tokens]] },
    mark: { reason: "ambiguous_stop", position: 1, path: "0", count: 1 },
  },
])("a run killed $when asks nothing again, however often it is taken up", async given => {
  const { reply, cut, saved, sent, spent, mark } = given;
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ look: "seen" });
  const provider = await modelServer(reply, submit());
  const server = await askingProcess(stored, desk, provider, { isHindered: true });
  const run = await admittedAsking(stored, desk);
  await server.ask("cut", run.id, cut);
  await startRun(server, run);
  await expect.poll(() => provider.received.length, patience).toBe(sent);
  await expect.poll(() => outline(database, run.id), patience).toEqual(whole.slice(0, saved));
  await expect.poll(() => charged(database), patience).toEqual(spent);
  await server.kill();
  const rows = await storedRows(database, run.id);
  const next = await askingProcess(stored, desk, provider);
  await expect(next.ask("result", run.id)).rejects.toThrow("run_interrupted");
  await next.ask("shutdown");
  await next.ask("launch");
  await next.ask("ready");
  await expect(next.ask("result", run.id)).rejects.toThrow("run_interrupted");
  expect(await interruptions(database, run.id)).toEqual([mark]);
  expect(await storedRows(database, run.id)).toEqual(rows);
  expect([provider.received.length, calls(desk)]).toEqual([sent, []]);
  expect(await charged(database)).toEqual(spent);
});
