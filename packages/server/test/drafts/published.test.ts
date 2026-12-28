import { expect, test, vi } from "vitest";

import { call } from "../support/api-workspace.js";
import { publishServer } from "../support/publish-workspace.js";
import { echoing } from "../support/ref-workspace.js";

// Each publish checks the draft's types in a worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

interface Draft {
  version: number;
  base: string;
  overlay: object;
  published?: { commit: string; version: number };
}

test("versions only go up across a write, a revert and a publish, and every older version is a conflict", async () => {
  const p = await publishServer();
  const read = async () => (await p.read()) as Draft;
  const written = await p.draft(echoing("second"));
  const reverted = ((await call(p.port, "DELETE", "/draft")).json as Draft).version;
  const again = await p.draft(echoing("second"));
  expect((await p.publish(again)).status).toBe(200);
  const published = (await read()).version;
  const versions = [0, written, reverted, again, published];
  expect([...versions].sort((a, b) => a - b)).toEqual(versions);
  expect(new Set(versions).size).toBe(versions.length);
  for (const old of versions.slice(0, -1)) {
    const body = JSON.stringify({ version: old, overlay: echoing("third") });
    expect(await call(p.port, "PUT", "/draft", body)).toMatchObject({ status: 409, json: { code: "conflict" } });
    expect(await p.publish(old)).toMatchObject({ status: 409, json: { code: "conflict" } });
  }
  expect((await read()).version).toBe(published);
});

test("published names the commit and the version of the last publish, until the next publish replaces it", async () => {
  const p = await publishServer();
  const read = async () => (await p.read()) as Draft;
  expect(await read()).not.toHaveProperty("published");
  const mine = await p.draft(echoing("second"));
  const answer = (await p.publish(mine)).json as { commit: string };
  const first = { commit: answer.commit, version: mine };
  expect((await read()).published).toEqual(first);
  await p.draft(echoing("third"));
  expect((await read()).published).toEqual(first);
  await call(p.port, "DELETE", "/draft");
  expect((await read()).published).toEqual(first);
  // Another client publishes; one that sent `mine` and lost the answer then sees the publish was not its own.
  const theirs = await p.draft(echoing("third"));
  expect((await p.publish(theirs)).status).toBe(200);
  const latest = (await read()).published;
  expect(latest).toEqual({ commit: p.branch(), version: theirs });
  expect(latest?.version).not.toBe(mine);
});

test("a publish of the draft a fresh store holds changes nothing and is refused as invalid", async () => {
  const p = await publishServer();
  const answer = await p.publish(0);
  const message = "The draft changes nothing: it holds no file";
  expect([answer.status, answer.json]).toEqual([400, { code: "invalid", message }]);
  expect(await p.read()).toEqual({ version: 0, base: p.head, overlay: {} });
  expect(p.branch()).toBe(p.head);
});
