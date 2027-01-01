import { randomUUID } from "node:crypto";

import { expect, it } from "vitest";

import type { JsonObject } from "@quasit/core";

import { prepareStart } from "../../../dist/saved/start/prepare.js";
import type { AskedTest, TestMay } from "../../../src/saved/admit/asked.js";
import type { TestStart } from "../../../src/saved/start/start.js";
import { decisions } from "../../support/durable/decisions.js";
import { principal } from "../../support/durable/saves.js";
import { selectionOf } from "../../support/saved/checking.js";
import { staying } from "../../support/saved/checks.js";
import { id, version } from "../../support/saved/saving.js";
import { clockId, startingWorkspace } from "../../support/saved/starting.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("the check that a test is started by", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  async function testing() {
    const workspace = await startingWorkspace(url(), opening);
    const { mailId, requesting, taskOf, versions } = workspace;
    const send = { kind: "connection", id: id(mailId), tool: "send" } as const;
    const clock = { kind: "builtin", id: clockId } as const;
    const grant = {
      ...{ taskId: taskOf("prompted"), version: version(versions.prompted ?? ""), provider: "a", model: "b" },
      ...{ maxRequests: 1, maxTokens: 1 },
    };
    const may = { live: [send], modelGrants: [grant] };
    const given = { input: {}, answers: [{ target: clock, kind: "mock", output: {} }] } as const;
    const start = await provenTest(workspace, { may, given });
    const startedWith = (changed: Partial<TestStart>) =>
      prepareStart(requesting, randomUUID(), { ...start, ...changed });
    return { workspace, start, startedWith, send, clock, grant };
  }

  it("lets just this test start, and none that may do more or is given other answers", async () => {
    const { workspace, start, startedWith, send, clock, grant } = await testing();
    const { admit, prepared } = workspace;
    const others: Readonly<Record<string, Partial<AskedTest>>> = {
      "one call more": { may: { live: [send, clock], modelGrants: [grant] } },
      "one grant more": { may: { live: [send], modelGrants: [grant, { ...grant, model: "c" }] } },
      "other answers": { given: { input: {}, answers: [] } },
    };
    for (const [name, changed] of Object.entries(others)) {
      expect(await startedWith(changed), name).toMatchObject({
        refusals: [{ code: "other_test", kind: "check", id: start.validationId }],
      });
    }
    expect(await admit(await prepared(start))).toEqual({ state: "admitted" });
    // The one above answers for the clock, which acts on what live runs share.
    const asking = await provenTest(workspace, { may: { live: [clock], modelGrants: [] } });
    expect(await startedWith(asking)).toMatchObject({ refusals: [{ code: "no_private_state", ...clock }] });
  });

  it("is refused for what its start would be refused for", async () => {
    const { workspace, start, startedWith, send, clock, grant } = await testing();
    const { caseId, checks, draftId, taskOf } = workspace;
    const live = (...targets: TestMay["live"]) => ({ may: { live: targets, modelGrants: [] } });
    const granted = (...grants: TestMay["modelGrants"]) => ({ may: { live: [], modelGrants: grants } });
    const answered = (output: JsonObject) => ({
      given: { input: {}, answers: [{ target: clock, kind: "mock", output }] as const },
    });
    const rows: readonly (readonly [Partial<AskedTest>, string, string])[] = [
      [live({ ...send, tool: "" }), "malformed", "unrecordable"],
      [live(send, send), "malformed", "unrecordable"],
      [granted(grant, grant), "malformed", "unrecordable"],
      [granted({ ...grant, provider: "\0" }), "malformed", "unrecordable"],
      [answered({ n: NaN }), "malformed", "unrecordable"],
      [answered({ n: 2 ** 60 }), "malformed", "unrecordable"],
      [{ given: { caseId, ...start.given } }, "malformed", "unknown_check"],
      [{ root: taskOf("greet"), given: { caseId } }, "unknown member", "unknown_check"],
    ];
    const { root, may, given } = start;
    for (const [index, [changed, reason, code]] of rows.entries()) {
      const scope = { kind: "test", root, may, given, ...changed } as const;
      const checked = await checks.selections.check(selectionOf(principal, draftId, scope), staying());
      expect(checked, String(index)).toEqual({ state: "refused", reason });
      expect(await startedWith(changed), String(index)).toMatchObject({ refusals: [{ code }] });
    }
  });
});
