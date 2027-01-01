import { expect, it } from "vitest";

import type { Sender } from "@quasit/api";
import { lookupReceipt } from "@quasit/api/internal";

import { decisions } from "../../support/durable/decisions.js";
import { behindProxy, withToken } from "../../support/proxy.js";
import { apiWorkspace, refusalOf, senderTo } from "../../support/saved/api.js";
import { changed } from "../../support/saved/commands.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("people behind a proxy", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("each have what they sent under their own name, and nothing of it for the other", async () => {
    const { appWith, services, pool } = await apiWorkspace(url(), opening);
    const mayOperate = () => Promise.resolve(true);
    const { listener, tokenOf } = await behindProxy(appWith({ operating: { ...services.operating, mayOperate } }));
    listener.open();
    const send = senderTo(listener.port ?? 0);
    const viaOf = async (sub: string): Promise<Sender> => {
      const headers = { "Content-Type": "application/json", ...withToken(await tokenOf(sub)) };
      return (path, request) => send(path, { ...request, headers });
    };
    const change = { op: "setServer", limits: {}, captureConversation: false, failureTaskId: null };
    const ann = await viaOf("ann");
    const ben = await viaOf("ben");
    const ofAnn = await changed(ann, [{ ...change, maxSessions: 1 }]);
    const { requestId } = ofAnn;
    expect(ofAnn.actor).toBe("ann");
    expect(await lookupReceipt({ requestId }, { via: ann })).toEqual(ofAnn);
    const ofBen = await changed(ben, [{ ...change, maxSessions: 2 }]);
    expect(await lookupReceipt({ requestId: ofBen.requestId }, { via: ben })).toEqual(ofBen);
    const unknown = { status: 400, code: "invalid", reason: "malformed", pointer: "/requestId" };
    expect(await refusalOf(lookupReceipt({ requestId }, { via: ben }))).toEqual(unknown);
    const { rows } = await pool.query("SELECT actor FROM quasit_activation WHERE actor IS NOT NULL ORDER BY seq");
    expect(rows).toEqual([{ actor: "ann" }, { actor: "ben" }]);
  });
});
