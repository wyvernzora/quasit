import { getClientConfig } from "@dbos-inc/dbos-sdk/internal/utils";
import { expect, it } from "vitest";

import { databaseUrl } from "../../../store-postgres/test/database.js";
import { driverParameters, otherServer, setVariables } from "../../../store-postgres/test/driver-parameters.js";
import { defaults, libraryConfig } from "../../dist/durable/library.js";

it("no PG variable changes where the SDK connects", () => {
  setVariables({ ...otherServer, QUASIT_TEST_DATABASE_URL: "postgres://tester@db.example/admin" });
  const url = databaseUrl("worker");
  const named = { host: "db.example", port: 5432, user: "tester", database: "worker" };
  // The function the SDK makes the configuration of each of its clients and pools with.
  expect(driverParameters(getClientConfig(libraryConfig({ ...defaults, url }).systemDatabaseUrl))).toMatchObject(named);
});
