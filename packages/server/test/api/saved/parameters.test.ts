import { Hono } from "hono";
import { expect, it } from "vitest";

import { FormRefusal, queryOf } from "../../../src/api/saved/request.js";

const listParameters = queryOf("listSavedRuns");

/** What the query is read as, or that it is refused. */
async function read(query: string) {
  const app = new Hono().get("/", c => c.json(listParameters(c)));
  app.onError((error, c) => c.json(error instanceof FormRefusal ? "refused" : "failed"));
  return (await app.request("/?" + query)).json();
}

it.each([
  ["an integer and text", "limit=10&test=true&task=5", { limit: 10, test: "true", task: "5" }],
  ["an integer that is not written plainly", "limit=1e1", "refused"],
  ["text that is given twice", "test=true&test=true", "refused"],
  ["an integer that is given twice", "limit=10&limit=10", "refused"],
])("reads the parameters of a query: %s", async (_, query, told) => {
  expect(await read(query)).toEqual(told);
});
