import { expect, test } from "vitest";

import { statusHash } from "../../src/routes/queries.js";
import { route } from "../../src/routes/hashes.js";

test("a hash names the runs narrowed to a status the list offers", () => {
  expect(statusHash("failed")).toBe("#runs?status=failed");
  expect(route(statusHash("failed"))).toEqual({ view: "runs", status: "failed" });
  expect(route("#runs?workflow=w-1&status=running")).toEqual({ view: "runs", workflow: "w-1", status: "running" });
});

test("a status the list does not offer narrows nothing", () => {
  expect(route("#runs?status=")).toEqual({ view: "runs" });
  expect(route("#runs?status=broken")).toEqual({ view: "runs" });
  expect(route("#runs?status=constructor")).toEqual({ view: "runs" });
});
