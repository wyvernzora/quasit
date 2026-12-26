import { expect, it } from "vitest";

import { baseUrl, credential, SecretError } from "@quasit/connections";

it.each(["https://user@t.example", "https://:placeholder@t.example"])("rejects a URL with credentials: %s", href => {
  expect(() => baseUrl(href, "/c/url")).toThrow(
    new Error("Expected an http or https URL without credentials, query or fragment at /c/url"),
  );
});

it("rejects a URL that is not text", () => {
  expect(() => baseUrl(["https://t.example"], "/c/url")).toThrow(new Error("Expected nonempty text at /c/url"));
});

it("rejects a header name that is not a token", () => {
  expect(() => credential({ header: "X Key", secret: "A" }, { A: "x" }, "c", "/c/auth")).toThrow(
    new Error("Invalid header name at /c/auth/header"),
  );
});

it("rejects an environment variable name that starts with a digit, even if the variable is set", () => {
  expect(() => credential({ header: "X-Key", secret: "1A" }, { "1A": "x" }, "c", "/c/auth")).toThrow(
    new Error("Invalid environment variable name at /c/auth/secret"),
  );
});

it.each([" x", "x "])("rejects a secret with whitespace at either end: %j", value => {
  expect(() => credential({ header: "X-Key", secret: "A" }, { A: value }, "c", "/c/auth")).toThrow(
    new SecretError(
      "secret_invalid",
      "/c/auth/secret",
      "Environment variable A for connection c is not a valid header value",
    ),
  );
});

it.each([
  ["unset", {}, "secret_missing", "is missing or empty"],
  ["empty", { A: "" }, "secret_missing", "is missing or empty"],
  ["not a header value", { A: "x\ny" }, "secret_invalid", "is not a valid header value"],
])("names a secret that is %s by a code and the path of its entry", (_, env, code, rule) => {
  let thrown: unknown;
  try {
    credential({ header: "X-Key", secret: "A" }, env, "c", "/c/auth");
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(SecretError);
  expect(thrown).toMatchObject({
    code,
    path: "/c/auth/secret",
    message: "Environment variable A for connection c " + rule,
  });
});
