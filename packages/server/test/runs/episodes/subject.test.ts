import { expect, it, vi } from "vitest";

import { codes, QuasitError } from "@quasit/core";

import { recordFailure, recordTransitions } from "../../../src/runs/episodes/subject.js";
import { type FailureSubject, storeRecovery, type SubjectFailure } from "../../../src/store/notices/events.js";
import { decidePoll, type PollDecision, type PollFacts } from "../../../src/triggers/progress/outcome.js";
import { mail, withReporters } from "../../store/notices/fixture.js";

vi.setConfig({ testTimeout: 30_000 });

type Transitions = Pick<PollDecision, "sourceFailure" | "targetRefusal">;

const preserve = { kind: "preserve" } as const;
const sourceFails: Transitions = { sourceFailure: { kind: "enter", error: "provider" }, targetRefusal: preserve };
const targetRefuses: Transitions = { sourceFailure: preserve, targetRefusal: { kind: "enter", error: "invalid" } };

const polled = (facts: Partial<PollFacts>) =>
  decidePoll({
    result: { kind: "returned", items: [1] },
    settled: true,
    availability: { kind: "open" },
    now: 1_800_000_000_000,
    ...facts,
  });
const provisional = polled({ result: { kind: "provisional" }, settled: false });
const timedOut = { kind: "failed", error: "timeout" } as const;

interface Reported {
  readonly earlier?: readonly Transitions[];
  /** In their order, each in a transaction of its own. */
  readonly decisions: readonly Transitions[];
  /** The reason of each event that began an episode, for each decision. */
  readonly began: readonly (readonly string[])[];
  readonly failing: readonly FailureSubject["kind"][];
}

withReporters("the failures of subjects", ({ begin, committed, guard, someoneWaits, events, episodes }) => {
  const report = (decided: Transitions) => committed(session => recordTransitions(session, "mail", decided, mail));
  const both = { earlier: [sourceFails, targetRefuses] };

  it.each<[string, Reported]>([
    [
      "a checked failure before the source has settled, once, and none of the timeout before it",
      {
        earlier: [targetRefuses],
        decisions: [provisional, polled({ result: timedOut, settled: false }), polled({ result: timedOut })],
        began: [[], ["timeout"], []],
        failing: ["source_failure", "target_refusal"],
      },
    ],
    [
      "nothing of a provisional timeout whose end is unknown",
      {
        ...both,
        decisions: [
          provisional,
          polled({ result: { kind: "unknown", excluded: true, reconciled: true }, settled: false }),
        ],
        began: [[], []],
        failing: ["source_failure", "target_refusal"],
      },
    ],
    [
      "the refusal of a poll whose source is healthy again",
      {
        earlier: [sourceFails],
        decisions: [polled({ availability: { kind: "refused", error: "invalid" } })],
        began: [["invalid"]],
        failing: ["target_refusal"],
      },
    ],
    ["the recovery of both by an admission", { ...both, decisions: [polled({})], began: [[]], failing: [] }],
    [
      "the admission and the refusal of a schedule, which has no source",
      {
        ...both,
        decisions: [{ sourceFailure: preserve, targetRefusal: { kind: "clear" } }, targetRefuses],
        began: [[], ["invalid"]],
        failing: ["source_failure", "target_refusal"],
      },
    ],
  ])("stores %s", async (_, { earlier = [], decisions, began, failing }) => {
    for (const decided of earlier) {
      await report(decided);
    }
    const reasons: string[][] = [];
    for (const decided of decisions) {
      reasons.push((await report(decided)).map(({ reason }) => reason));
    }
    expect(reasons).toEqual(began);
    const stored = (await episodes()) as { kind: string; failing: boolean }[];
    expect(stored.filter(episode => episode.failing).map(({ kind }) => kind)).toEqual(failing);
    expect(await events()).toHaveLength(earlier.length + began.flat().length);
  });

  it("keeps a connection and a workflow of one ID apart, and the events of both after a repair", async () => {
    const down = new QuasitError(codes.unavailable, "secret-token at mail.example");
    const connection: SubjectFailure = { kind: "connection", id: "mail", name: "mail" };
    const workflow: SubjectFailure = { kind: "workflow", id: "mail", name: "Mail" };
    const stored = [
      await committed(session => recordFailure(session, connection, down)),
      await committed(session => recordFailure(session, workflow, down)),
    ];
    await committed(session => storeRecovery(session, connection));
    expect(await episodes()).toEqual([
      { kind: "connection", subject: "mail", episode: "1", failing: false },
      { kind: "workflow", subject: "mail", episode: "1", failing: true },
    ]);
    expect(await events()).toEqual(stored);
  });

  it("begins a new episode for a failure that waited for a recovery", async () => {
    await report(sourceFails);
    const recovering = await begin();
    await guard(recovering);
    await recordTransitions(recovering, "mail", polled({}), mail);
    const failing = report(sourceFails);
    await someoneWaits();
    await recovering.query("COMMIT");
    expect(await failing).toMatchObject([{ episode: "2" }]);
  });

  it.each<[string, unknown, string]>([
    ["a failure of this server", new QuasitError(codes.unavailable, "secret-token at mail.example"), "unavailable"],
    ["any other error", Object.assign(new Error("secret-token"), { code: "secret-token" }), "internal"],
    ["what is no error", { password: "secret-token" }, "internal"],
  ])("keeps only a known code of %s", async (_, failure, reason) => {
    await committed(session => recordFailure(session, { kind: "connection", id: "mail", name: "mail" }, failure));
    const [event] = await events();
    expect(event).toEqual({
      kind: "connection",
      subject: "mail",
      episode: "1",
      reason,
      occurredAt: expect.any(Number) as number,
    });
  });
});
