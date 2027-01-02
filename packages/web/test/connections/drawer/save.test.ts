import { expect, onTestFinished, test, vi } from "vitest";

import type { ConnectionForm } from "../../../src/connections/drawer/form.js";
import type { LiveSettings } from "../../../src/saved/settings.js";
import { markup, textOf } from "../../support/markup.js";
import { headsOf, refusal } from "../../support/saved-api.js";
import { connectionOf, openedSettings, automationOf, providerOf } from "../../support/settings-api.js";

const mail = connectionOf();
const form: ConnectionForm = {
  ...{ kind: "mcp", name: "mail", url: mail.address, secret: "hunter2", header: "Authorization", account: "me" },
};

async function opened(given: Partial<LiveSettings>, answer?: () => Response | Promise<Response>) {
  const server = await openedSettings({ automations: [automationOf()], ...given }, answer);
  return { server, ...(await import("../../../src/connections/drawer/save.js")) };
}

test("a connection is sent with its secret, and nothing else of the settings is", async () => {
  const { server, saveConnection } = await opened({ connections: [connectionOf({ tools: ["send"] })] });
  const end = await saveConnection({ ...form, account: "you" }, connectionOf({ tools: ["send"] }));
  expect(end).toMatchObject({ isSaved: true });
  const auth = { header: "Authorization", secret: "mail", account: "you" };
  expect(server.sent.map(({ changes }) => changes)).toEqual([
    [
      { op: "setConnection", ...connectionOf({ tools: ["send"], auth }) },
      { op: "setSecret", name: "mail", account: "you", value: "hunter2" },
    ],
  ]);
});

test.each([
  ["name", { rejections: [{ code: "connection_name_taken" }] }, "Another connection has this name."],
  ["url", { reason: "malformed", pointer: "/changes/0/address" }, "This is not valid."],
  ["header", { reason: "malformed", pointer: "/changes/0/auth/header" }, "This is not valid."],
  [
    "account",
    { rejections: [{ code: "account_contradicted" }] },
    "Another connection with this secret names another account.",
  ],
  [
    "secret",
    { reason: "secret_value", pointer: "/changes/1/value" },
    "A value has 1 to 8192 visible ASCII characters, and spaces only between them.",
  ],
  [undefined, { rejections: [{ code: "connection_refused" }] }, "It has a name, a URL or a header that is not valid."],
])("what the server refuses is told at %s", async (field, details, text) => {
  const { saveConnection } = await opened({}, () => Response.json({ code: "rejected", ...details }, { status: 422 }));
  expect(await saveConnection(form)).toEqual(field ? { errors: { [field]: text } } : { errors: {}, refused: text });
});

test("a save whose answer was lost is saved by the next one, which changes nothing", async () => {
  const nothing = { code: "rejected", rejections: [{ code: "nothing_changed" }] };
  const answers = [() => refusal(503), () => Response.json(nothing, { status: 422 })];
  const { server, saveConnection } = await opened({ connections: [mail] }, () => {
    const connections = [connectionOf({ address: "https://mail.invalid/v2" })];
    server.now = { ...server.now, heads: headsOf({ liveId: "a2" }), connections };
    return answers.shift()?.() ?? expect.fail("Nothing more is sent");
  });
  expect(await saveConnection({ ...form, secret: "", url: "https://mail.invalid/v2" }, mail)).toEqual({
    errors: {},
    isSaved: true,
  });
  expect(answers).toEqual([]);
});

test("an earlier save never writes its secret over that of a later one", async () => {
  const first = Promise.withResolvers<Response>();
  const answers = [() => first.promise];
  const { server, saveConnection } = await opened({ connections: [mail] }, () => answers.shift()?.() ?? completed());
  const completed = () => {
    const heads = headsOf({ liveId: "a2" });
    server.now = { ...server.now, heads };
    return Response.json({ state: "completed", result: { created: [] }, heads });
  };
  const sent = () => server.sent.map(({ changes }) => /"value":"(.*?)"/.exec(JSON.stringify(changes))?.[1]);
  const earlier = saveConnection({ ...form, secret: "one" }, mail, "earlier");
  const later = saveConnection({ ...form, secret: "two" }, mail, "later");
  await vi.waitFor(() => {
    expect(server.sent).not.toEqual([]);
  });
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(sent()).toEqual(["one"]);

  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  answers.push(...Array.from({ length: 3 }, () => () => Promise.resolve(refusal(503))));
  first.resolve(refusal(503));
  await vi.advanceTimersByTimeAsync(8_000);
  expect(await later).toMatchObject({ isSaved: true });
  const { commandOf } = await import("../../../src/saved/command.js");
  commandOf("earlier").askAgain();
  await vi.advanceTimersByTimeAsync(8_000);
  expect(await earlier).toMatchObject({ refused: "The settings changed again before this was done. Try again." });
  expect(sent()).toEqual(["one", "one", "one", "one", "two", "one"]);
});

test("a name that another connection keeps its secret under by then is refused", async () => {
  const { server, saveConnection } = await opened({});
  server.now = { ...server.now, heads: headsOf({ liveId: "a2" }), connections: [connectionOf({ name: "post" })] };
  const errors = { name: "Connection post already uses a secret named mail." };
  expect(await saveConnection(form)).toEqual({ errors });
  expect(server.sent).toHaveLength(1);
});

test("a connection that changed on the server is shown in both versions, without the secret", async () => {
  const { server, saveConnection } = await opened({ connections: [mail] });
  const stored = connectionOf({ address: "https://other.invalid" });
  server.now = { ...server.now, heads: headsOf({ liveId: "a2" }), connections: [stored] };
  const typed = { ...form, url: "https://mine.invalid" };
  const end = await saveConnection(typed, mail);
  const { ConnectionTold } = await import("../../../src/connections/drawer/told.js");
  const told = textOf(
    markup(ConnectionTold, { ...{ end, form: typed, opened: mail }, action: "", onLoad: () => undefined }),
  );
  expect(told).toMatch(/URL\s+https:\/\/mine\.invalid\s+https:\/\/other\.invalid/);
  expect(JSON.stringify(end) + told).not.toContain("hunter2");
});

test("a name that a model provider keeps its key under is refused", async () => {
  const providers = [providerOf({ auth: { secret: "mail", account: "me" } })];
  const { server, saveConnection } = await opened({ providers });
  expect(await saveConnection(form)).toEqual({ errors: { name: "Provider own already uses a secret named mail." } });
  expect(server.sent).toEqual([]);
});

const notPlain = "Enter an http or https URL without a user, a query or a fragment.";

test.each([
  [{ name: "" }, { name: "Enter a name." }],
  [{ name: "new", url: "mail.invalid" }, { url: "Enter a URL." }],
  [{ name: "new", url: "https://mail.invalid/mcp?key=1" }, { url: notPlain }],
  [{ name: "new", url: "https://mail.invalid/mcp#key" }, { url: notPlain }],
  [{ name: "new", url: "https://me:key@mail.invalid/mcp" }, { url: notPlain }],
  [{ name: "new", url: "ftp://mail.invalid/mcp" }, { url: notPlain }],
  [{ name: "two words" }, { name: "Use letters, digits, hyphens and underscores." }],
  [{ name: "mail" }, { name: "Connection post already uses a secret named mail." }],
  [
    { name: "new", url: "", header: "", account: "" },
    { url: "Enter a URL.", header: "Enter the header’s name.", account: "Enter whose account the secret is of." },
  ],
])("of %j nothing is sent", async (typed, errors) => {
  const { server, saveConnection } = await opened({ connections: [connectionOf({ name: "post" })] });
  expect(await saveConnection({ ...form, ...typed })).toEqual({ errors });
  expect(server.sent).toEqual([]);
});

const again = "Type the secret again: it was given for another scheme, host or port.";

test.each([
  ["another host", "https://other.invalid/mcp", again],
  ["another port", "https://mail.invalid:8443/mcp", again],
  ["http for https", "http://mail.invalid/mcp", again],
  ["another path", "https://mail.invalid/v2", undefined],
  ["a host that another connection sends it to", "https://post.invalid/v2", undefined],
])("the drawer asks for the secret of a connection that gets %s only if it is new", async (_name, url, error) => {
  const post = connectionOf({ connectionId: "post", name: "post", address: "https://post.invalid" });
  const { server, saveConnection } = await opened({ connections: [mail, post] });
  const { ConnectionFields } = await import("../../../src/connections/drawer/fields.js");
  const shown = (secret: string, errors = {}) =>
    textOf(markup(ConnectionFields, { form: { ...form, url, secret }, onForm: () => undefined, errors, opened: mail }));
  expect(shown("").includes(again)).toBe(error !== undefined);
  // A save that was refused for it says so no longer than it is so.
  expect(shown("", { secret: again }).includes(again)).toBe(error !== undefined);
  expect(shown("hunter2", { secret: again })).not.toContain(again);

  expect(await saveConnection({ ...form, url, secret: "" }, mail)).toMatchObject(
    error === undefined ? { isSaved: true } : { errors: { secret: error } },
  );
  expect(server.sent).toHaveLength(error === undefined ? 1 : 0);
  expect(await saveConnection({ ...form, url }, mail)).toMatchObject({ isSaved: true });
});

test("the secret is asked for again for another account, and not while the account is left out", async () => {
  const { server, saveConnection } = await opened({ connections: [mail] });
  const save = (account: string) => saveConnection({ ...form, account, secret: "" }, mail);
  expect(await save("you")).toEqual({
    errors: { secret: "Type the secret again: it was given for another account." },
  });
  expect(await save("")).toEqual({ errors: { account: "Enter whose account the secret is of." } });
  expect(server.sent).toEqual([]);
});
