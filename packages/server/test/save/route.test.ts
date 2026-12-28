import { mkdir, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";

import { Hono } from "hono";
import { expect, test } from "vitest";

import type { OverlayCatalog } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

import { saveRoute } from "../../src/save/route.js";
import { scratch } from "../../../../test/git-fixture.js";

const manifest = "description: Echo\ndriver: typescript\ninput: { type: object }\noutput: { type: object }\n";
const loaded = { files: new Map(), directories: new Map() } as unknown as Awaited<
  ReturnType<OverlayCatalog["overlaid"]>
>;

async function served(overlaid: OverlayCatalog["overlaid"]) {
  const save = await realpath(await scratch());
  await mkdir(join(save, "tasks"));
  const app = new Hono();
  saveRoute(app, { overlaid, overlays: false, save });
  const post = (path: string) =>
    app.request("/files", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ overlay: { [path]: manifest } }),
    });
  return { save, post };
}

test("a save whose files cannot be read back once written answers 500, not a refusal that wrote nothing", async () => {
  const loads: number[] = [];
  const { save, post } = await served(() => {
    loads.push(loads.length);
    // The load before the write passes; the read back after it is refused.
    return loads.length === 1 ? Promise.resolve(loaded) : Promise.reject(new QuasitError(codes.invalid, "refused"));
  });
  const got = await post("tasks/one/task.yaml");
  expect([got.status, await got.json()]).toEqual([500, { code: "internal" }]);
  expect(await readFile(join(save, "tasks/one/task.yaml"), "utf8")).toBe(manifest);
});

test("saves run one at a time: a second save loads only once the first has written", async () => {
  const held = Promise.withResolvers<typeof loaded>();
  const loads: string[] = [];
  const { post } = await served(overlay => {
    const paths = [...overlay.keys()].join();
    loads.push(paths);
    return paths === "tasks/one/task.yaml" ? held.promise : Promise.resolve(loaded);
  });
  const first = post("tasks/one/task.yaml");
  await expect.poll(() => loads).toEqual(["tasks/one/task.yaml"]);
  const second = post("tasks/two/task.yaml");
  // The second save waits behind the first, whose load is held.
  await new Promise(resolve => setTimeout(resolve, 600));
  expect(loads).toEqual(["tasks/one/task.yaml"]);
  held.resolve(loaded);
  expect((await first).status).toBe(200);
  expect((await second).status).toBe(200);
  expect(loads).toEqual(["tasks/one/task.yaml", "", "tasks/two/task.yaml", ""]);
});
