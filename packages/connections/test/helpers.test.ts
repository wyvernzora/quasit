import { expect, it } from "vitest";

import { baseUrl, credential, SecretError } from "@quasit/connections";

import { secretsOf } from "./secrets.js";

it.each(["https://user@t.example", "https://:placeholder@t.example"])("rejects a URL with credentials: %s", href => {
  expect(() => baseUrl(href, "/c/url")).toThrow(
    new Error("Expected an http or https URL without credentials, query or fragment at /c/url"),
  );
});

it("rejects a URL that is not text", () => {
  expect(() => baseUrl(["https://t.example"], "/c/url")).toThrow(new Error("Expected nonempty text at /c/url"));
});

it.each([
  ["is not a token", "X Key"],
  ["names the type of the body", "Content-Type"],
  ["names the host", "Host"],
  ["names the host in lower case", "host"],
  ["says how a connection is kept", "Connection"],
  ["says how long the body is", "Content-Length"],
  ["says how the body is framed", "Transfer-Encoding"],
  ["asks for another protocol", "Upgrade"],
  ["asks for a go-ahead", "Expect"],
  ["says how long a connection is kept", "Keep-Alive"],
  ["announces a header behind the body", "Trailer"],
  ["is that of an object's prototype", "__proto__"],
])("rejects a header name that %s", (_, header) => {
  expect(() => credential({ header, secret: "a" }, secretsOf({ a: "x" }), "c", "/c/auth")).toThrow(
    new Error("Invalid header name at /c/auth/header"),
  );
});

const nameRule = "Expected a secret name of 1 to 64 of A-Z a-z 0-9 _ - at /c/auth/secret";

it.each(["a.b", "a b", "a/b", "ä", "x".repeat(65), "QUASIT_SECRET_A=1", "Bearer made-up"])(
  "rejects the secret name %j without quoting it, even when a secret of that name is held",
  name => {
    let thrown: unknown;
    try {
      credential({ header: "X-Key", secret: name }, secretsOf({ [name]: "x" }), "c", "/c/auth");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toEqual(new Error(nameRule));
    expect(thrown).not.toBeInstanceOf(SecretError);
    expect((thrown as Error).message).not.toContain(name);
  },
);

it.each(["a", "Z", "0", "_", "-", "tickets-token", "QUASIT_SECRET_TICKETS_TOKEN", "x".repeat(64)])(
  "sends the value held under the secret name %j",
  name => {
    const secrets = secretsOf({ [name]: "Bearer made-up", other: "made-up-other" });
    expect(credential({ header: "X-Key", secret: name }, secrets, "c", "/c/auth")).toEqual({
      header: "X-Key",
      secret: "Bearer made-up",
    });
  },
);

it("looks up only the name the entry gives", () => {
  const asked: string[] = [];
  const secrets = (name: string) => {
    asked.push(name);
    return { value: "made-up" };
  };
  credential({ header: "X-Key", secret: "tickets-token" }, secrets, "c", "/c/auth");
  expect(asked).toEqual(["tickets-token"]);
});

it.each([
  ["secret_missing", "is not set"],
  ["secret_unreadable", "does not decrypt with the server's key"],
  ["secrets_off", "cannot be read because the secret store is off"],
] as const)("names a secret whose lookup answers %s by that code and the path of its entry", (code, rule) => {
  let thrown: unknown;
  try {
    credential({ header: "X-Key", secret: "tickets-token" }, secretsOf({}, code), "c", "/c/auth");
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(SecretError);
  expect(thrown).toMatchObject({
    code,
    path: "/c/auth/secret",
    message: "Secret tickets-token for connection c " + rule,
  });
});
