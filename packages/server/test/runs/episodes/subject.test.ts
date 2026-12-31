import { expect, it, vi } from "vitest";

import { codes, QuasitError } from "@quasit/core";

import { recordFailure, recordTriggerOutcome, type TriggerOutcome } from "../../../src/runs/episodes/subject.js";
import { type FailureSubject, storeRecovery } from "../../../src/store/notices/events.js";
import { withReporters } from "../../store/notices/fixture.js";

vi.setConfig({ testTimeout: 30_000 });

const down = new QuasitError(codes.unavailable, "secret-token at mail.example");
const sourceFailed: TriggerOutcome = { kind: "source_failed", failure: down };
const targetRefused: TriggerOutcome = { kind: "target_refused", failure: new QuasitError(codes.invalid, "input") };

withReporters("the failures of subjects", ({ begin, committed, guard, someoneWaits, events, episodes }) => {
  const report = (outcome: TriggerOutcome) => committed(session => recordTriggerOutcome(session, "mail", outcome));

  const source = (failing: boolean) => ({ kind: "source_failure", subject: "mail", episode: "1", failing });
  const target = (failing: boolean) => ({ kind: "target_refusal", subject: "mail", episode: "1", failing });

  it("ends the failure of a source that answers, though its target refuses, and the refusal only by an admission", async () => {
    await report(sourceFailed);
    await report({ kind: "source_succeeded" });
    expect(await report(targetRefused)).toMatchObject({ kind: "target_refusal", reason: "invalid" });
    expect(await episodes()).toEqual([source(false), target(true)]);
    await report({ kind: "source_succeeded" });
    expect(await report(targetRefused)).toBeUndefined();
    expect(await episodes()).toEqual([source(false), target(true)]);
    await report({ kind: "target_admitted" });
    expect(await episodes()).toEqual([source(false), target(false)]);
    expect(await events()).toHaveLength(2);
  });

  it("leaves the refusal of a target whose source fails", async () => {
    await report(targetRefused);
    await report(sourceFailed);
    expect(await episodes()).toEqual([source(true), target(true)]);
  });

  it("leaves the failure of a source whose target is admitted", async () => {
    await report(sourceFailed);
    await report(targetRefused);
    await report({ kind: "target_admitted" });
    expect(await episodes()).toEqual([source(true), target(false)]);
  });

  it.each(["busy", "interrupted", "stopped"] as const)("leaves both failures of a workflow that was %s", async kind => {
    await report(sourceFailed);
    await report(targetRefused);
    expect(await report({ kind })).toBeUndefined();
    expect(await episodes()).toEqual([source(true), target(true)]);
  });

  it("keeps a connection and a workflow of one ID apart, and the events of both after a repair", async () => {
    const connection: FailureSubject = { kind: "connection", id: "mail" };
    const workflow: FailureSubject = { kind: "workflow", id: "mail" };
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
    await report(sourceFailed);
    const recovering = await begin();
    await guard(recovering);
    await recordTriggerOutcome(recovering, "mail", { kind: "source_succeeded" });
    const failing = report(sourceFailed);
    await someoneWaits();
    await recovering.query("COMMIT");
    expect(await failing).toMatchObject({ episode: "2" });
  });

  it.each<[string, unknown, string]>([
    ["a failure of this server", down, "unavailable"],
    ["any other error", Object.assign(new Error("secret-token"), { code: "secret-token" }), "internal"],
    ["what is no error", { password: "secret-token" }, "internal"],
  ])("keeps only a known code of %s", async (_, failure, reason) => {
    await report({ kind: "source_failed", failure });
    const [event] = await events();
    expect(event).toEqual({
      kind: "source_failure",
      subject: "mail",
      episode: "1",
      reason,
      occurredAt: expect.any(Number) as number,
    });
  });
});
