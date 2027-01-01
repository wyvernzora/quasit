import { isDeepStrictEqual } from "node:util";

import { expect, test } from "vitest";

import { limitsFor } from "@quasit/core";

import { authorityMoves } from "../../../src/saved/activate/effect/access.js";
import type { SavedConnection } from "../../../src/saved/activate/settings/form.js";
import type { Asked, TestMay } from "../../../src/saved/admit/asked.js";
import { runTerms, type TermsRead } from "../../../src/saved/admit/terms.js";
import type { Digest, ObjectId } from "../../../src/saved/identity/ids.js";
import type { LinkedBinding, Target } from "../../../src/saved/link/target.js";
import type { AuthorityRow } from "../../../src/store/saved/operations/authorities.js";
import { httpConnection, settingsOf } from "../../support/saved/operating.js";
import { callOf, type GivenTask, taskCall, toolCall } from "../../support/saved/selections.js";
import { id, version } from "../../support/saved/saving.js";
import { situation } from "../../support/saved/situations.js";

const auth = { header: "authorization", secret: "token", account: "team" };
const mail = httpConnection("mail", { auth, tools: ["send", "read"] });
const store = { id: id("b1"), name: "kv/get" };
const send: Target = { kind: "connection", id: id("mail"), tool: "send" };
const stored = (pins?: Pick<LinkedBinding, "with">) => callOf({ kind: "builtin", id: store.id }, pins, "stored");
const tasks: Readonly<Record<string, GivenTask>> = {
  root: {
    tools: [
      toolCall("mail", "send", {}, "mail"),
      taskCall("prompted", {}, "ask"),
      toolCall("mail", "read", {}, "reading"),
    ],
  },
  prompted: { driver: "inference", source: "Answer kindly.\n", tools: [stored({ with: { namespace: "notes" } })] },
  unrelated: { tools: [toolCall("gone", "send")] },
};

interface Given {
  readonly mail?: Partial<SavedConnection>;
  readonly held?: readonly string[];
  readonly tasks?: typeof tasks;
  readonly limits?: { readonly maxModelRequests?: number; readonly maxBytes?: number };
}

const sideOf = ({ held = ["token"], limits = { maxModelRequests: 7 }, ...given }: Given = {}) =>
  situation(
    settingsOf({ connections: [{ ...mail, ...given.mail }], server: { limits } }),
    { ...tasks, ...given.tasks },
    held,
    [store],
  );

type Side = ReturnType<typeof sideOf>;

/** The count of every access that there is under the settings, each of which was given once. */
const countsOf = (side: Side): readonly AuthorityRow[] =>
  authorityMoves(situation(settingsOf({}), {}), side).map(({ kind, subjectId, revoked }) => ({
    ...{ kind, subjectId, generation: "1", revoked },
  }));

const live: Asked = { kind: "live", root: id("root") };
const testing = (may: Partial<TestMay> = {}, of = "root"): Asked => ({
  ...{ kind: "test", root: id("root"), may: { live: [], modelGrants: [], ...may } },
  case: { id: "c1", taskId: id(of), version: version("c1-v1"), digest: "0" as Digest },
});
const grant = (given: Partial<TestMay["modelGrants"][number]> = {}) => ({
  ...{ taskId: id("prompted"), version: version("prompted-v1"), provider: "a", model: "b" },
  ...{ maxRequests: 2, maxTokens: 100 },
  ...given,
});

/** With what was read as it should be, or otherwise. */
function outcomeOf(given: Given, asked: Asked, read: (side: Side) => Partial<TermsRead> = () => ({})) {
  const side = sideOf(given);
  const right = { situation: side, checked: [...side.tasks.values()], authorities: countsOf(side) };
  return runTerms({ ...right, ...read(side) }, asked);
}

function termsOf(given: Given, asked: Asked) {
  const outcome = outcomeOf(given, asked);
  if (outcome.state === "refused") {
    throw new Error("Refused: " + JSON.stringify(outcome.refusals));
  }
  return outcome.terms;
}

const allowedIn = ({ tasks: admitted }: ReturnType<typeof termsOf>) =>
  admitted.flatMap(({ bindings }) => bindings.map(({ alias, allowed }) => [alias, allowed]));

test("a live run may use all that its root leads to, and no more", () => {
  const side = sideOf();
  const selected = (name: string, bindings: readonly unknown[]) => {
    const { digest, driver, abi, product } = side.tasks.get(name) ?? {};
    return { id: name, version: `${name}-v1`, name, driver, authored: digest, abi, product, bindings };
  };
  expect(termsOf({}, live)).toEqual({
    tasks: [
      selected("root", [
        { alias: "mail", target: send, name: "http-mail/send", allowed: true },
        { alias: "ask", target: { kind: "task", id: "prompted" }, name: "prompted", allowed: true },
        { alias: "reading", target: { ...send, tool: "read" }, name: "http-mail/read", allowed: true },
      ]),
      selected("prompted", [{ alias: "stored", target: { kind: "builtin", id: "b1" }, name: "kv/get", allowed: true }]),
    ],
    connections: [{ id: "mail", driver: "http", address: mail.address, header: "authorization", account: "team" }],
    authorities: [
      { kind: "connection", subjectId: "mail", generation: "1" },
      { kind: "grant", subjectId: '["mail","send"]', generation: "1" },
      { kind: "grant", subjectId: '["mail","read"]', generation: "1" },
    ],
    models: { kind: "pinned" },
    limits: limitsFor({ maxModelRequests: 7 }),
  });
});

const connection = { kind: "connection", id: "mail" };
const unknownAccount = { mail: { auth: { ...auth, account: null } } };
const beyond: Target = { kind: "connection", id: id("gone"), tool: "send" };
const noAuthority = (tool: string) => ({ code: "no_authority", ...connection, tool });
const notChecked = { code: "not_checked", kind: "task", id: "prompted" };

/** The counts with this one changed, or without it. */
const counting = (subjectId: string, changed?: Partial<AuthorityRow>) => (side: Side) => ({
  authorities: countsOf(side).flatMap(row =>
    row.subjectId === subjectId ? (changed ? [{ ...row, ...changed }] : []) : [row],
  ),
});
/** A check of the prompt as it was then. */
const checking = (changed: Partial<TermsRead["checked"][number]>) => (side: Side) => ({
  checked: [...side.tasks.values()].map(task => (task.id === id("prompted") ? { ...task, ...changed } : task)),
});

test.each<[string, Given, Asked, readonly object[], Parameters<typeof outcomeOf>[2]?]>([
  [
    "a helper without a product that this server can run",
    { tasks: { prompted: { source: "export default (" } } },
    live,
    [{ code: "unprepared_task", kind: "task", id: "prompted" }],
  ],
  ["a helper that was checked for another ABI", {}, live, [notChecked], checking({ abi: "inference-0" })],
  ["a helper of which another product was checked", {}, live, [notChecked], checking({ product: "0" as Digest })],
  [
    "a helper of which another version was checked",
    {},
    live,
    [notChecked],
    checking({ version: version("prompted-v0") }),
  ],
  ["a test by a check for another ABI", {}, testing(), [notChecked], checking({ abi: "inference-0" })],
  ["an account that nobody knows", unknownAccount, live, [{ code: "unknown_account", ...connection }]],
  ["a credential that is gone", { held: [] }, live, [{ code: "missing_secret", ...connection }]],
  [
    "a tool that is not in the list",
    { mail: { tools: ["read"] } },
    live,
    [{ code: "no_grant", ...connection, tool: "send" }],
  ],
  [
    "a key-value tool without a namespace",
    { tasks: { root: { tools: [stored()] } } },
    live,
    [{ code: "not_granted", kind: "task", id: "root" }],
  ],
  ["a connection without a count", {}, live, [noAuthority("send"), noAuthority("read")], counting("mail")],
  [
    "a connection that was taken away",
    {},
    live,
    [noAuthority("send"), noAuthority("read")],
    counting("mail", { revoked: true }),
  ],
  ["a grant that was taken away", {}, live, [noAuthority("send")], counting('["mail","send"]', { revoked: true })],
  [
    "a grant of all tools of which only that of one is counted",
    { mail: { tools: "all" } },
    live,
    [noAuthority("send"), noAuthority("read")],
    counting('["mail",null]', { subjectId: '["mail","send"]' }),
  ],
  [
    "a test that calls a connection of an unknown account",
    unknownAccount,
    testing({ live: [send] }),
    [{ code: "unknown_account", ...connection }],
  ],
  [
    "a test without one of its helpers",
    { tasks: { root: { tools: [taskCall("lost")] } } },
    testing(),
    [{ code: "unknown_task", kind: "task", id: "lost" }],
  ],
  [
    "a test of another task's case that calls what it does not reach, and pays for another version",
    {},
    testing({ live: [beyond], modelGrants: [grant({ version: version("prompted-v0") })] }, "prompted"),
    [
      { code: "other_owner", kind: "case", id: "c1" },
      { code: "not_reached", ...beyond },
      { code: "not_reached", kind: "task", id: "prompted" },
    ],
  ],
])("%s is refused", (_, given, asked, refusals, read) => {
  expect(outcomeOf(given, asked, read)).toEqual({ state: "refused", refusals });
});

test("a test needs of a connection only what it asks to call, and pays only for what it was granted", () => {
  // All that could keep a live run from it, none of which the terms tell from a tool that the test left out.
  for (const given of [{}, unknownAccount, { held: [] }, { mail: { tools: [] } }]) {
    const answered = termsOf(given, testing({ live: [{ kind: "task", id: id("prompted") }] }));
    expect(allowedIn(answered)).toEqual([
      ["mail", false],
      ["ask", true],
      ["reading", false],
      ["stored", false],
    ]);
    expect(answered).toMatchObject({ connections: [], authorities: [], models: { kind: "granted", grants: [] } });
  }
  const asked = testing({ live: [send, { kind: "builtin", id: store.id }], modelGrants: [grant()] });
  // It reads nothing of the connection, and so needs no grant for that.
  const calling = termsOf({ mail: { tools: ["send"] } }, asked);
  expect(allowedIn(calling).filter(([, allowed]) => !allowed)).toEqual([["reading", false]]);
  const { connections, authorities } = termsOf({}, live);
  expect(calling).toMatchObject({
    connections,
    authorities: authorities.slice(0, 2),
    models: { kind: "granted", grants: [grant()] },
  });
});

test("no run pays beyond its exact grants, or records beyond the limits of the settings", () => {
  const disguised = { ...grant(), revision: "prompted-v0" };
  expect(() => outcomeOf({}, testing({ modelGrants: [disguised] }))).toThrow("must have no other members");
  const paying = testing({ modelGrants: [grant({ maxRequests: 8 })] });
  expect(() => outcomeOf({}, paying)).toThrow("modelGrants/0/maxRequests must not be over the run's maxModelRequests");
  expect(() => outcomeOf({ limits: { maxBytes: 2 ** 40 } }, live)).toThrow("A durable run can have at most");
});

test.each<[string, Partial<SavedConnection>, boolean]>([
  ["address", { address: "https://other.example.test/" }, true],
  ["account", { auth: { ...auth, account: "other" } }, true],
  ["header", { auth: { ...auth, header: "x-key" } }, true],
  ["name", { name: "post" }, false],
  ["secret of the same account", { auth: { ...auth, secret: "next" } }, false],
])("with another %s, a connection is another one just when its count moves", (_, change, isOther) => {
  const held = ["token", "next"];
  const connectionsOf = (given: Given) => termsOf(given, live).connections;
  const moves = authorityMoves(sideOf({ held }), sideOf({ held, mail: change }));
  expect({
    identity: !isDeepStrictEqual(connectionsOf({ held }), connectionsOf({ held, mail: change })),
    count: moves.some(({ kind, subjectId }) => kind === "connection" && subjectId === ("mail" as ObjectId)),
  }).toEqual({ identity: isOther, count: isOther });
});
