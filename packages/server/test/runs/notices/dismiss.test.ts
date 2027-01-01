import { expect, it, vi } from "vitest";

import { dismissNotice } from "../../../src/runs/notices/dismiss.js";
import type { FailureKey } from "../../../src/store/notices/events.js";
import { decisions } from "../../support/durable/decisions.js";
import { broken, notifyingWorkspace } from "../../support/saved/notices.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

withPostgres("the dismissal of a notice", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  async function open() {
    const workspace = await notifyingWorkspace(url(), opening);
    const { stores, operating } = workspace;
    const dismissing = { decide: stores.decide, mayOperate: operating.mayOperate };
    const dismiss = (key: FailureKey, reason = "known", actor = "someone") =>
      dismissNotice(dismissing, key, { actor, reason });
    return { ...workspace, dismiss };
  }

  it("is final, and never takes the place of another decision", async () => {
    const { fail, decide, dismiss, pending, runs } = await open();
    const key = await fail(broken("c1"));
    const dismissed = await dismiss(key);
    const decision = { disposition: "dismissed", actor: "someone", reason: "known" };
    expect(dismissed).toMatchObject({ state: "decided", decision });
    expect(await pending()).toEqual([]);
    expect(await dismiss(key, "no longer known", "another")).toEqual(dismissed);
    expect(await decide(key)).toEqual(dismissed);
    expect(await runs()).toEqual([]);

    const told = await fail(broken("c2"));
    const admitted = await decide(told);
    expect(admitted).toMatchObject({ decision: { disposition: "admitted" } });
    expect(await dismiss(told)).toEqual(admitted);
  });

  it("is refused without the right to it, without a reason that can be stored and without a failure", async () => {
    const { fail, dismiss, pending, present } = await open();
    const key = await fail(broken("c1"));
    for (const reason of [" ", "a\0b", "\ud800", "é".repeat(2049)]) {
      await expect(dismiss(key, reason), JSON.stringify(reason)).rejects.toMatchObject({ code: "invalid" });
    }
    expect(await dismiss({ ...key, episode: "2" })).toEqual({ state: "unknown" });
    present.mayOperate = false;
    expect(await dismiss(key)).toEqual({ state: "unauthorized" });
    expect(await pending()).toHaveLength(1);
  });
});
