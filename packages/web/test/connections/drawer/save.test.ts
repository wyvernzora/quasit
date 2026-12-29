import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Connection, Settings } from "@quasit/api";

import { ApiError } from "../../../src/api/client.js";
import { type ConnectionForm, emptyForm } from "../../../src/connections/drawer/form.js";
import { removeConnection } from "../../../src/connections/page/remove.js";
import { type Opened, type SaveDeps, saveConnection, startSave } from "../../../src/connections/drawer/save.js";
import { completion, saveOff, settle, shownOf } from "../../../src/connections/drawer/settle.js";
import type { SettingsAnswer } from "../../../src/settings/document.js";
import type { WorkflowsState, WriteOutcome } from "../../../src/settings/workflows-state.js";
import { settingsOf } from "../../support/settings.js";

const FAKE = "Bearer made-up-token";
const answer = (connections: Settings["connections"], version = 1): SettingsAnswer => ({
  version,
  settings: settingsOf({ connections }),
  problems: [],
});
const withSecret: Connection = { driver: "mcp", url: "u", auth: { header: "Authorization", secret: "crm-token" } };
const added: Connection = { driver: "mcp", url: "u", auth: { header: "Authorization", secret: "crm" } };
const bare: Connection = { driver: "mcp", url: "u" };
const form = (fields: Partial<ConnectionForm>): ConnectionForm => ({ ...emptyForm, name: "crm", url: "u", ...fields });
const lost = new TypeError("Failed to fetch");
const conflict = new ApiError(409, "conflict", "The settings changed");
const invalid = (path: string) => new ApiError(400, "invalid", "Bad at /settings/connections/crm" + path);
const refusedAt = (path: string) => "The server refused this: Bad at /settings/connections/crm" + path;
const changedRefusal = {
  refused:
    "crm changed on the server since this form was opened, so these changes were not saved. Close this form and" +
    " open it again to edit the current version.",
};
/** A settings write as the log shows it: its version, its connections, and the names of the secrets it sets. */
const sent = (version: number, connections: object, secrets?: string) =>
  "PUT /settings v" + String(version) + " " + JSON.stringify(connections) + (secrets ? " secrets " + secrets : "");

/** Every request a save made of its own, outside the settings writes it is given: there must be none. */
let fetched: string[] = [];
beforeEach(() => {
  fetched = [];
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    fetched.push((init?.method ?? "GET") + " " + path);
    return Promise.resolve(new Response(null, { status: 204 }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(fetched.filter(line => line.startsWith("PUT /secrets"))).toEqual([]);
});

/**
 * A server that answers each settings write in turn, by default storing the document sent, and logs every write in
 * order, the values of the secrets it carries apart.
 */
function server(read: SettingsAnswer, outcomes: WriteOutcome[]) {
  const log: string[] = [];
  const values: string[] = [];
  const deps: SaveDeps & { readonly deleteSecret: (name: string) => Promise<unknown> } = {
    answer: read,
    write: body => {
      const names = body.secrets && Object.keys(body.secrets).join(",");
      log.push(sent(body.version, body.settings.connections ?? {}, names));
      values.push(...Object.values(body.secrets ?? {}));
      const stored = { version: body.version + 1, settings: body.settings as SettingsAnswer["settings"], problems: [] };
      return Promise.resolve(outcomes.shift() ?? { answer: stored });
    },
    deleteSecret: name => {
      log.push("DELETE /secrets/" + name);
      return Promise.resolve();
    },
  };
  return { deps, log, values };
}

test("a new connection with a secret is one settings write carrying the secret and the entry naming it", async () => {
  const { deps, log, values } = server(answer({}), []);
  expect(await saveConnection(deps, form({ secret: FAKE }))).toEqual({ saved: "crm", added: true });
  expect(log).toEqual([sent(1, { crm: added }, "crm")]);
  expect(values).toEqual([FAKE]);
  const plain = server(answer({}), []);
  expect(await saveConnection(plain.deps, form({}))).toEqual({ saved: "crm", added: true });
  expect(plain.log).toEqual([sent(1, { crm: bare })]);
});

test("after a 409, a document whose other entry names that secret is refused and written over no more", async () => {
  const other: Connection = { driver: "mcp", url: "u", auth: { header: "h", secret: "crm" } };
  const { deps, log, values } = server(answer({}), [{ error: conflict, reread: { answer: answer({ other }, 2) } }]);
  expect(await saveConnection(deps, form({ secret: FAKE }))).toEqual({
    errors: { name: "Connection other already uses a secret named crm." },
  });
  expect(log).toEqual([sent(1, { crm: added }, "crm")]);
  expect(values).toEqual([FAKE]);
});

test("a secret typed over an unchanged entry changed in another window is refused after the 409", async () => {
  const opened = { name: "crm", entry: withSecret };
  const elsewhere = { ...withSecret, url: "elsewhere" };
  const { deps, log } = server(answer({ crm: withSecret }), [
    { error: conflict, reread: { answer: answer({ crm: elsewhere }, 2) } },
  ]);
  expect(await saveConnection(deps, form({ secret: FAKE }), opened)).toEqual(changedRefusal);
  expect(log).toEqual([sent(1, { crm: withSecret }, "crm-token")]);
});

test("a 409 writes once more over the document read again, after the same checks", async () => {
  const { deps, log, values } = server(answer({}), [{ error: conflict, reread: { answer: answer({ b: bare }, 4) } }]);
  expect(await saveConnection(deps, form({ secret: FAKE }))).toEqual({ saved: "crm", added: true });
  expect(log).toEqual([sent(1, { crm: added }, "crm"), sent(4, { b: bare, crm: added }, "crm")]);
  expect(values).toEqual([FAKE, FAKE]);
  const twice = server(answer({}), [
    { error: conflict, reread: { answer: answer({}, 2) } },
    { error: conflict, reread: { answer: answer({}, 3) } },
  ]);
  expect(await saveConnection(twice.deps, form({ secret: FAKE }))).toEqual({
    refused: "The settings changed again while this was saved. Save again.",
  });
  expect(twice.log).toHaveLength(2);
  const unread = server(answer({}), [{ error: conflict, reread: { error: "offline" } }]);
  expect(await saveConnection(unread.deps, form({}))).toEqual({
    refused: "The settings could not be read again: offline",
  });
});

const notKnown =
  "The server did not confirm the save, so whether crm was saved is not known. Close this form and look at the" +
  " connection; set its secret again if it does not work.";
const unknown = { unknown: notKnown };
type Reread = NonNullable<Extract<WriteOutcome, { error: unknown }>["reread"]>;

test("a write not answered is never followed by another: saved, or not known, in one write", async () => {
  const run = async (read: SettingsAnswer, typed: Partial<ConnectionForm>, reread: Reread, opened?: Opened) => {
    const { deps, log, values } = server(read, [{ error: lost, reread }]);
    const result = await saveConnection(deps, form(typed), opened);
    expect(log).toHaveLength(1);
    expect(values.length).toBeLessThanOrEqual(1);
    return result;
  };
  // No value typed: saved when the settings read hold the entry as written, else not known.
  expect(await run(answer({}), {}, { answer: answer({ crm: bare }, 2) })).toEqual({ saved: "crm", added: true });
  expect(await run(answer({}), {}, { answer: answer({}, 2) })).toEqual(unknown);
  expect(await run(answer({}), {}, { answer: answer({ crm: { ...bare, url: "v" } }, 2) })).toEqual(unknown);
  expect(await run(answer({}), {}, { error: "offline" })).toEqual({
    unknown: notKnown + " The settings could not be read again: offline",
  });
  // A value typed: not known, whatever the settings read hold.
  for (const reread of [
    { answer: answer({ crm: added }, 2) },
    { answer: answer({}, 2) },
    { answer: answer({ crm: { ...added, url: "v" } }, 2) },
  ]) {
    expect(await run(answer({}), { secret: FAKE }, reread)).toEqual(unknown);
  }
  expect(await run(answer({}), { secret: FAKE }, { error: "offline" })).toEqual({
    unknown: notKnown + " The settings could not be read again: offline",
  });
  // An edit with a value whose entry another window changed is not known, never refused as changed.
  const opened = { name: "crm", entry: withSecret };
  const elsewhere = answer({ crm: { ...withSecret, url: "elsewhere" } }, 2);
  expect(await run(answer({ crm: withSecret }), { secret: FAKE }, { answer: elsewhere }, opened)).toEqual(unknown);
  // After a 409, a write not answered ends the same ways.
  const after = server(answer({}), [
    { error: conflict, reread: { answer: answer({}, 2) } },
    { error: lost, reread: { answer: answer({ crm: added }, 3) } },
  ]);
  expect(await saveConnection(after.deps, form({ secret: FAKE }))).toEqual(unknown);
  expect(after.log).toHaveLength(2);
});

test("a 5xx answer, which the database may still apply, ends not known and is never said as not saved", async () => {
  const unavailable = new ApiError(503, "unavailable", "The settings store is not available");
  for (const error of [unavailable, new ApiError(500, "internal", "x"), new ApiError(502, "502", "Bad Gateway")]) {
    const { deps, log } = server(answer({}), [{ error }]);
    const result = await saveConnection(deps, form({ secret: FAKE }));
    expect(result).toEqual(unknown);
    expect(log).toHaveLength(1);
    expect(completion(settle(form({ secret: FAKE }), result), false, "crm").toast).toBe(
      "The server did not confirm the save, so whether crm was saved is not known.",
    );
  }
});

test("an unanswered add with a value ends not known: Save off, the field empty, the value in one body only", async () => {
  const { deps, log, values } = server(answer({}), [{ error: lost, reread: { answer: answer({ crm: added }, 2) } }]);
  const result = await saveConnection(deps, form({ secret: FAKE }));
  expect(result).toEqual(unknown);
  expect(log).toEqual([sent(1, { crm: added }, "crm")]);
  expect(values).toEqual([FAKE]);
  const settled = settle(form({ secret: FAKE }), result);
  expect(settled).toEqual({ form: form({}), errors: {}, refused: notKnown, unknown: true });
  expect(JSON.stringify(settled)).not.toContain(FAKE);
  expect([saveOff(settled, false), saveOff(settle(form({}), { refused: "no" }), false)]).toEqual([true, false]);
  expect(shownOf(settled)).toEqual({ errors: {}, refused: notKnown, unknown: true });
  expect(saveOff(shownOf(settled), false)).toBe(true);
  expect(shownOf(settle(form({ secret: FAKE }), { refused: "no" }))).toEqual({ errors: {}, refused: "no" });
  expect([saveOff(undefined, false), saveOff(undefined, true)]).toEqual([false, true]);
  // Another window deleted the connection before the reread: not known, and the connection is not put back.
  const gone = server(answer({}), [{ error: lost, reread: { answer: answer({}, 3) } }]);
  expect(await saveConnection(gone.deps, form({ secret: FAKE }))).toEqual(unknown);
  expect(gone.log).toHaveLength(1);
});

test("a refusal of the secret says under Secret the page's own words, and the value is in no string", async () => {
  const atSecrets = new ApiError(400, "invalid", "Expected a valid header value as each value at /secrets");
  const off = new ApiError(403, "secrets_off", "The secret store is off");
  const cases = [
    [atSecrets, "The server refused the value: it must be visible ASCII characters and spaces between them."],
    [off, "The secret store is off: set QUASIT_ENCRYPTION_KEY to keep secrets"],
  ] as const;
  for (const [error, said] of cases) {
    const { deps, log } = server(answer({}), [{ error }]);
    const result = await saveConnection(deps, form({ secret: " " + FAKE }));
    expect(result).toEqual({ errors: { secret: said } });
    expect(log).toHaveLength(1);
    const settled = settle(form({ secret: " " + FAKE }), result);
    expect(settled.form.secret).toBe(" " + FAKE);
    expect(JSON.stringify(shownOf(settled))).not.toContain(FAKE);
    expect(JSON.stringify({ ...settled, form: undefined })).not.toContain(FAKE);
  }
});

test("a refusal of the document is placed under the field its path names, else by the buttons", async () => {
  const field = server(answer({}), [{ error: invalid("/url") }]);
  expect(await saveConnection(field.deps, form({ secret: FAKE }))).toEqual({ errors: { url: refusedAt("/url") } });
  const buttons = server(answer({}), [{ error: invalid("") }]);
  expect(await saveConnection(buttons.deps, form({ secret: FAKE }))).toEqual({ refused: refusedAt("") });
  const other = server(answer({}), [{ error: new ApiError(413, "too_large", "The body is too large") }]);
  expect(await saveConnection(other.deps, form({ secret: FAKE }))).toEqual({
    refused: "The server answered 413 too_large.",
  });
  // A one-letter value hides nothing of the server's own refusal.
  const letter = server(answer({}), [{ error: invalid("/url") }]);
  expect(await saveConnection(letter.deps, form({ secret: "a" }))).toEqual({ errors: { url: refusedAt("/url") } });
});

test("the secret's value is in nothing a save returns, though a failing answer echoes the body", async () => {
  const value = 'Bearer made-up "quoted" back\\slash';
  const body = JSON.stringify({ version: 1, settings: answer({ crm: added }).settings, secrets: { crm: value } });
  const echoes: WriteOutcome[] = [
    { error: new ApiError(503, "unavailable", "Could not store " + body) },
    { error: new ApiError(500, "internal", value) },
    { error: new TypeError("Failed " + body), reread: { error: "offline " } },
    { error: new TypeError("Failed " + value), reread: { answer: answer({}, 2) } },
  ];
  const forms = [JSON.stringify(value).slice(1, -1), value];
  const opened = { name: "crm", entry: withSecret };
  for (const echo of echoes) {
    const runs = [
      saveConnection(server(answer({}), [echo]).deps, form({ secret: value })),
      saveConnection(server(answer({ crm: withSecret }), [echo]).deps, form({ url: "v", secret: value }), opened),
    ];
    for (const result of await Promise.all(runs)) {
      expect("saved" in result).toBe(false);
      const settled = settle(form({}), result);
      const said = JSON.stringify([settled, completion(settled, false, "crm").toast]);
      for (const each of forms) {
        expect(JSON.stringify(result)).not.toContain(each);
        expect(said).not.toContain(each);
      }
    }
  }
});

test("of two windows adding the same name the second is refused, its secret set by no write", async () => {
  const first = server(answer({}), []);
  expect(await saveConnection(first.deps, form({ secret: FAKE }))).toEqual({ saved: "crm", added: true });
  const second = server(answer({}), [{ error: conflict, reread: { answer: answer({ crm: added }, 2) } }]);
  expect(await saveConnection(second.deps, form({ url: "v", secret: "Bearer made-up-token-2" }))).toEqual({
    errors: { name: "A connection named crm already exists." },
  });
  expect(second.log).toHaveLength(1);
  // An entry the same as this form's is another window's too.
  const same = server(answer({}), [{ error: conflict, reread: { answer: answer({ crm: added }, 2) } }]);
  expect(await saveConnection(same.deps, form({ secret: "Bearer made-up-token-2" }))).toEqual({
    errors: { name: "A connection named crm already exists." },
  });
  expect(same.log).toHaveLength(1);
  expect(same.values).toEqual(["Bearer made-up-token-2"]);
  // Once that window has read the document again, nothing is sent.
  const later = server(answer({ crm: added }), []);
  expect(await saveConnection(later.deps, form({ secret: FAKE }))).toEqual({
    errors: { name: "A connection named crm already exists." },
  });
  expect(later.log).toEqual([]);
  for (const name of ["constructor", "__proto__"]) {
    const odd = server(answer({ plain: bare }), []);
    expect(await saveConnection(odd.deps, form({ name }))).toEqual({ saved: name, added: true });
  }
});

test("a name another entry names as its secret is refused with nothing sent, though the server holds no secret", async () => {
  const { deps, log } = server(
    answer({ other: { driver: "mcp", url: "u", auth: { header: "h", secret: "crm" } } }),
    [],
  );
  expect(await saveConnection(deps, form({ secret: FAKE }))).toEqual({
    errors: { name: "Connection other already uses a secret named crm." },
  });
  expect(log).toEqual([]);
});

test("an edit sends its secret under the name the entry gives, with the document as held when the entry is unchanged", async () => {
  const opened = { name: "crm", entry: withSecret };
  const only = server(answer({ crm: withSecret }), []);
  expect(await saveConnection(only.deps, form({ secret: FAKE }), opened)).toEqual({ saved: "crm", added: false });
  expect(only.log).toEqual([sent(1, { crm: withSecret }, "crm-token")]);
  expect(only.values).toEqual([FAKE]);
  const gaining = server(answer({ crm: bare }), []);
  const first = { name: "crm", entry: bare };
  expect(await saveConnection(gaining.deps, form({ url: "v", secret: FAKE }), first)).toEqual({
    saved: "crm",
    added: false,
  });
  expect(gaining.log).toEqual([sent(1, { crm: { ...added, url: "v" } }, "crm")]);
  const unchanged = server(answer({ crm: withSecret }), []);
  expect(await saveConnection(unchanged.deps, form({}), opened)).toEqual({ saved: "crm", added: false });
  expect(unchanged.log).toEqual([]);
  const changed = server(answer({ crm: withSecret }), []);
  await saveConnection(changed.deps, form({ url: "v" }), opened);
  expect(changed.log).toEqual([sent(1, { crm: { ...withSecret, url: "v" } })]);
});

test("a connection changed or deleted on the server is refused and nothing is written", async () => {
  const opened = { name: "crm", entry: withSecret };
  const again = server(answer({ crm: { ...withSecret, url: "elsewhere" } }), []);
  expect(await saveConnection(again.deps, form({ url: "v", secret: FAKE }), opened)).toEqual(changedRefusal);
  expect(again.log).toEqual([]);
  const gone = server(answer({}), []);
  expect(await saveConnection(gone.deps, form({ url: "v" }), opened)).toEqual({
    refused: "crm was deleted on the server, so these changes were not saved.",
  });
  expect(gone.log).toEqual([]);
  const goneAfter = server(answer({ crm: withSecret }), [{ error: conflict, reread: { answer: answer({}, 2) } }]);
  expect(await saveConnection(goneAfter.deps, form({ url: "v" }), opened)).toEqual({
    refused: "crm was deleted on the server, so these changes were not saved.",
  });
  expect(goneAfter.log).toHaveLength(1);
  // An entry equal to the one this form writes is a change too: the page cannot tell who wrote it.
  const own = server(answer({ crm: { ...withSecret, url: "v" } }), []);
  expect(await saveConnection(own.deps, form({ url: "v" }), opened)).toEqual(changedRefusal);
  const ownAfter = server(answer({ crm: withSecret }), [
    { error: conflict, reread: { answer: answer({ crm: { ...withSecret, url: "v" } }, 2) } },
  ]);
  expect(await saveConnection(ownAfter.deps, form({ url: "v", secret: FAKE }), opened)).toEqual(changedRefusal);
  expect(ownAfter.values).toEqual([FAKE]);
  // The reviewer's case: the reread holds this connection with the authentication this form would write, while
  // another connection names that secret.
  const gaining = { name: "crm", entry: bare };
  const taken = answer({ crm: added, other: { driver: "mcp", url: "u", auth: { header: "h", secret: "crm" } } }, 2);
  const reviewer = server(answer({ crm: bare }), [{ error: conflict, reread: { answer: taken } }]);
  expect(await saveConnection(reviewer.deps, form({ secret: FAKE }), gaining)).toEqual(changedRefusal);
  expect(reviewer.values).toEqual([FAKE]);
});

test("the browser's checks send nothing", async () => {
  const { deps, log } = server(answer({}), []);
  expect(await saveConnection(deps, form({ name: "", secret: FAKE }))).toEqual({ errors: { name: "Enter a name." } });
  expect(log).toEqual([]);
});

test("no save deletes a secret, whatever fails", async () => {
  const outcomes: WriteOutcome[][] = [
    [{ error: invalid("/url") }],
    [{ error: lost, reread: { answer: answer({}) } }],
    [{ error: conflict, reread: { answer: answer({ crm: bare }) } }],
  ];
  const runs = outcomes.map(each => server(answer({}), each));
  for (const { deps } of runs) {
    await saveConnection(deps, form({ secret: FAKE }));
  }
  expect(runs.flatMap(each => each.log).filter(line => line.startsWith("DELETE"))).toEqual([]);
  expect(Object.keys(server(answer({}), []).deps).filter(key => key !== "deleteSecret")).toEqual(["answer", "write"]);
});

test("a settled save clears the value and says Added or Saved; one not saved keeps the value in the field", () => {
  expect(settle(form({ secret: FAKE }), { saved: "crm", added: true })).toEqual({
    form: form({}),
    errors: {},
    toast: "Added crm. Checking it and listing its tools. Applied at once; nothing to publish.",
  });
  expect(settle(form({}), { saved: "crm", added: false }).toast).toBe("Saved crm. Applied at once.");
  expect(settle(form({ secret: FAKE }), { refused: "No" })).toEqual({
    form: form({ secret: FAKE }),
    errors: {},
    refused: "No",
  });
  expect(settle(form({ secret: FAKE }), { errors: { header: "Bad" } })).toEqual({
    form: form({ secret: FAKE }),
    errors: { header: "Bad" },
  });
});

/** The settings store and the screen's reads a save starts from, with the read of the secrets never answering. */
function sources(state: WorkflowsState, outcomes: WriteOutcome[] = []) {
  const { deps, log } = server(state.answer ?? answer({}), outcomes);
  const refresh = vi.fn(() => new Promise<never>(() => undefined));
  const refreshRest = vi.fn();
  return { settings: { state, write: deps.write }, reads: { refresh, refreshRest }, log, refresh, refreshRest };
}

test("a save compares against the entry the form was opened on, never the latest document's", async () => {
  const opened = { name: "crm", entry: withSecret };
  const now = sources({ answer: answer({ crm: { ...withSecret, url: "elsewhere" } }) });
  expect(await startSave(now, form({ url: "v" }), opened)).toEqual(changedRefusal);
  expect(now.log).toEqual([]);
});

test("a save waits for no read, the secrets' included, and reads the screen again once it stored an edit", async () => {
  const timeout = new Promise(resolve => {
    setTimeout(() => {
      resolve("waited");
    }, 200);
  });
  const edit = sources({ answer: answer({ crm: withSecret }) });
  const saving = startSave(edit, form({ url: "v", secret: FAKE }), { name: "crm", entry: withSecret });
  expect(await Promise.race([saving, timeout])).toEqual({ saved: "crm", added: false });
  expect(edit.log).toHaveLength(1);
  expect(edit.refresh).toHaveBeenCalledOnce();
  const add = sources({ answer: answer({}) });
  expect(await startSave(add, form({}))).toEqual({ saved: "crm", added: true });
  expect(add.refresh).not.toHaveBeenCalled();
  // A refusal stored nothing: no read turns the form off while the field in error is to take the focus.
  const refused = sources({ answer: answer({}) }, [{ error: invalid("/url") }]);
  expect(await startSave(refused, form({}))).toEqual({ errors: { url: refusedAt("/url") } });
  expect(refused.refresh).not.toHaveBeenCalled();
  const lostAnswer = sources({ answer: answer({}) }, [{ error: lost, reread: { answer: answer({}, 2) } }]);
  expect(await startSave(lostAnswer, form({}))).toEqual(unknown);
  expect(lostAnswer.refresh).toHaveBeenCalledOnce();
  const same = sources({ answer: answer({ crm: bare }) });
  expect(await startSave(same, form({}), { name: "crm", entry: bare })).toEqual({ saved: "crm", added: false });
  expect([same.log, same.refresh.mock.calls]).toEqual([[], []]);
  for (const at of [edit, add, refused, lostAnswer, same]) {
    expect(at.refreshRest).not.toHaveBeenCalled();
  }
});

test("a save refused after a 409 read the settings again reads the rest again, and not the settings", async () => {
  const taken = { answer: answer({ crm: withSecret }, 2) };
  const late = sources({ answer: answer({}) }, [{ error: conflict, reread: taken }]);
  expect(await startSave(late, form({}))).toEqual({ errors: { name: "A connection named crm already exists." } });
  expect([late.refreshRest.mock.calls.length, late.refresh.mock.calls.length]).toEqual([1, 0]);
  // A 409 followed by a stored edit reads everything, once.
  const opened = { name: "crm", entry: bare };
  const again = { answer: answer({ crm: bare, other: bare }, 2) };
  const stored = sources({ answer: answer({ crm: bare }) }, [{ error: conflict, reread: again }]);
  expect(await startSave(stored, form({ url: "v" }), opened)).toEqual({ saved: "crm", added: false });
  expect([stored.refreshRest.mock.calls.length, stored.refresh.mock.calls.length]).toEqual([0, 1]);
  // A 409 whose read of the settings failed left them as they were, so the rest stays level with them.
  const unread = sources({ answer: answer({}) }, [{ error: conflict, reread: { error: "offline" } }]);
  expect(await startSave(unread, form({}))).toEqual({ refused: "The settings could not be read again: offline" });
  expect([unread.refreshRest.mock.calls.length, unread.refresh.mock.calls.length]).toEqual([0, 0]);
});

test("a save while the settings are read or written is refused at once, with nothing sent", async () => {
  for (const state of [{}, { answer: answer({}), busy: "writing" as const }]) {
    const at = sources(state);
    expect(await startSave(at, form({ secret: FAKE }))).toEqual({
      refused: "The settings are being read or written. Save again in a moment.",
    });
    expect(at.log).toEqual([]);
    expect(at.refresh).not.toHaveBeenCalled();
  }
});

test("a delete writes the settings without the connection and then deletes its secret", async () => {
  const read = answer({ crm: withSecret, other: { driver: "mcp", url: "u" } });
  const { deps, log } = server(read, [{ answer: answer({ other: { driver: "mcp", url: "u" } }) }]);
  expect(await removeConnection(deps.write, deps.deleteSecret, read, "crm")).toEqual({ removed: true });
  expect(log).toEqual([sent(1, { other: { driver: "mcp", url: "u" } }), "DELETE /secrets/crm-token"]);
});

test("a delete keeps the secret another entry names, and says why a write was refused", async () => {
  const shared = { crm: withSecret, crm2: withSecret };
  const kept = server(answer(shared), [{ answer: answer({ crm2: withSecret }) }]);
  expect(await removeConnection(kept.deps.write, kept.deps.deleteSecret, answer(shared), "crm")).toEqual({
    removed: true,
  });
  expect(kept.log.filter(line => line.startsWith("DELETE"))).toEqual([]);
  const run = async (outcome: WriteOutcome) => {
    const { deps, log } = server(answer({ crm: withSecret }), [outcome]);
    const result = await removeConnection(deps.write, deps.deleteSecret, answer({ crm: withSecret }), "crm");
    return [result, log.filter(line => line.startsWith("DELETE"))];
  };
  expect(await run({ error: new ApiError(409, "conflict", "Changed") })).toEqual([
    { refused: "The settings changed while this was open. Check the form and save again." },
    [],
  ]);
  expect(await run({ error: new ApiError(400, "invalid", "crm is bound by triage") })).toEqual([
    { refused: "crm is bound by triage" },
    [],
  ]);
  expect(await run({ error: lost, reread: { answer: answer({}) } })).toEqual([
    { removed: true },
    ["DELETE /secrets/crm-token"],
  ]);
  expect(await run({ error: lost, reread: { answer: answer({ crm: withSecret }) } })).toEqual([
    { refused: "The server did not answer, so the settings were read again." },
    [],
  ]);
});
