import { expect, it } from "vitest";

import { codes, QuasitError } from "@quasit/core";

import { failure, isPassing } from "../../src/store/failure.js";

const withCode = (code: unknown, message = "sentinel") => Object.assign(new Error(message), { code });

it.each([
  ...["ECONNREFUSED", "ECONNRESET", "ECONNABORTED", "EPIPE", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "EAI_AGAIN"],
  ...["08000", "08001", "08003", "08004", "08006", "08007", "08P01"],
  ...["25P03", "25P04", "40001", "40003", "40P01", "55P03"],
  ...["53000", "53100", "53200", "53300", "53400"],
  ...["57000", "57014", "57P01", "57P02", "57P03", "57P04", "57P05"],
])("a store failure with the code %s passes", code => {
  expect(isPassing(failure(withCode(code)))).toBe(true);
});

it.each([
  "Connection terminated",
  "Connection terminated unexpectedly",
  "Connection terminated due to connection timeout",
  "Client has encountered a connection error and is not queryable",
  "Query read timeout",
  "timeout exceeded when trying to connect",
  "timeout expired",
])('a store failure without a code that says "%s" passes', message => {
  expect(isPassing(failure(new Error(message)))).toBe(true);
});

it.each([
  ["a missing table", failure(withCode("42P01"))],
  ["a wrong password", failure(withCode("28P01"))],
  ["a fault inside Postgres", failure(withCode("XX000"))],
  ["a write in a transaction that only reads", failure(withCode("25006"))],
  ["a constraint that a transaction broke", failure(withCode("40002"))],
  ["an object that is in use", failure(withCode("55006"))],
  ["a name that does not resolve", failure(withCode("ENOTFOUND"))],
  ["a socket file that is absent", failure(withCode("ENOENT"))],
  ["a code that is a number", failure(withCode(57014))],
  ["text that is no JSON", failure(new SyntaxError("Unexpected token in Connection terminated"))],
  ["bytes that are no text", failure(withCode("ERR_ENCODING_INVALID_ENCODED_DATA"))],
  ["a missing table that is described as a lost connection", failure(withCode("42P01", "Connection terminated"))],
  ["no query", new QuasitError(codes.unavailable, "Connection terminated")],
  ["a query, but was not wrapped by a store", withCode("ECONNREFUSED")],
])("a failure from %s does not pass", (_, error) => {
  expect(isPassing(error)).toBe(false);
});
