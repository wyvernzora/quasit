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
  expect(() =>
    credential({ header: "X Key", secret: "QUASIT_SECRET_A" }, { QUASIT_SECRET_A: "x" }, "c", "/c/auth"),
  ).toThrow(new Error("Invalid header name at /c/auth/header"));
});

const prefixRule = "Expected the name of an environment variable that starts with QUASIT_SECRET_ at /c/auth/secret";

it("rejects an environment variable name with a hyphen after the prefix, even if the variable is set", () => {
  const name = "QUASIT_SECRET_A-B";
  expect(() => credential({ header: "X-Key", secret: name }, { [name]: "x" }, "c", "/c/auth")).toThrow(
    new Error(prefixRule),
  );
});

it.each(["PATH", "DATABASE_URL", "quasit_secret_x", "XQUASIT_SECRET_A"])(
  "rejects %s, a name outside the connection variables, even if the variable is set",
  name => {
    let thrown: unknown;
    try {
      credential({ header: "X-Key", secret: name }, { [name]: "x" }, "c", "/c/auth");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toEqual(new Error(prefixRule));
    expect(thrown).not.toBeInstanceOf(SecretError);
    expect((thrown as Error).message).not.toContain(name);
  },
);

it("rejects the bare prefix, even if the variable is set", () => {
  const name = "QUASIT_SECRET_";
  expect(() => credential({ header: "X-Key", secret: name }, { [name]: "x" }, "c", "/c/auth")).toThrow(
    new Error(prefixRule),
  );
});

it("accepts the prefix followed by one character", () => {
  expect(credential({ header: "X-Key", secret: "QUASIT_SECRET_A" }, { QUASIT_SECRET_A: "x" }, "c", "/c/auth")).toEqual({
    header: "X-Key",
    secret: "x",
  });
});

it.each([" x", "x "])("rejects a secret with whitespace at either end: %j", value => {
  expect(() =>
    credential({ header: "X-Key", secret: "QUASIT_SECRET_A" }, { QUASIT_SECRET_A: value }, "c", "/c/auth"),
  ).toThrow(
    new SecretError(
      "secret_invalid",
      "/c/auth/secret",
      "Environment variable QUASIT_SECRET_A for connection c is not a valid header value",
    ),
  );
});

it.each([
  ["unset", {}, "secret_missing", "is missing or empty"],
  ["empty", { QUASIT_SECRET_A: "" }, "secret_missing", "is missing or empty"],
  ["not a header value", { QUASIT_SECRET_A: "x\ny" }, "secret_invalid", "is not a valid header value"],
])("names a secret that is %s by a code and the path of its entry", (_, env, code, rule) => {
  let thrown: unknown;
  try {
    credential({ header: "X-Key", secret: "QUASIT_SECRET_A" }, env, "c", "/c/auth");
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(SecretError);
  expect(thrown).toMatchObject({
    code,
    path: "/c/auth/secret",
    message: "Environment variable QUASIT_SECRET_A for connection c " + rule,
  });
});
