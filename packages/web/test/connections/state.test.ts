import { expect, test } from "vitest";

import type { ToolList } from "@quasit/api/internal";

import { connectionState } from "../../src/connections/state.js";
import { headsOf } from "../support/saved-api.js";
import { connectionOf } from "../support/settings-api.js";

const mail = connectionOf();
const ofNobody = connectionOf({ auth: { header: "Authorization", secret: "mail", account: null } });
const installed = { heads: headsOf(), secrets: ["mail"], installation: { isUnread: false, unbuilt: [] } };
const unread = { ...installed, installation: { isUnread: true, unbuilt: [] } };
const unbuilt = { ...installed, installation: { isUnread: false, unbuilt: [{ connectionId: "mail", code: "x" }] } };
type Told = ToolList["connections"][number];
const toldAs = (state: Told["state"], isAsking = false, reason?: NonNullable<Told["reason"]>) => ({
  value: { builtins: [], connections: [{ connectionId: "mail", state, ...(reason && { reason }), tools: [] }] },
  ...{ liveId: "a1", isAsking },
});
const broken = (code: string) => ({ state: "broken", code });

test.each([
  ["its account is not known", ofNobody, broken("unknown_account")],
  ["its secret has no value", mail, broken("secret_missing"), { ...installed, secrets: [] }],
  ["the server could not build it", mail, broken("x"), unbuilt],
  ["its tools were listed", mail, { state: "working" }],
  ["its server does not answer now", mail, broken("unanswered"), installed, toldAs("seen")],
  ["its server refuses who asks", mail, broken("refused"), installed, toldAs("seen", false, "refused")],
  ["nobody can tell why", mail, broken("unlisted"), installed, toldAs("unknown", false, "unavailable")],
  ["it is asked again", mail, { state: "checking" }, installed, toldAs("unknown", true)],
  [
    "its tools were listed under other settings",
    mail,
    { state: "checking" },
    { ...installed, heads: headsOf({ liveId: "a2" }) },
  ],
  ["the server could not read its settings", mail, { state: "unready", code: "unread" }, unread, toldAs("unknown")],
  ["nothing was told in the end", mail, broken("unlisted"), installed, toldAs("unknown")],
  [
    "the tools could not be read",
    mail,
    { state: "unknown" },
    installed,
    { error: "503", liveId: "a1", isAsking: false },
  ],
])("where %s", (_, connection, state, now = installed, told = toldAs("listed")) => {
  expect(connectionState(connection, now, told)).toMatchObject(state);
});
