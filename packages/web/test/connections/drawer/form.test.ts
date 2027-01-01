import { expect, test } from "vitest";

import type { Connection } from "@quasit/api";

import {
  type ConnectionForm,
  emptyForm,
  entryOf,
  formErrors,
  formOf,
  secretNameOf,
} from "../../../src/connections/drawer/form.js";
import { settingsOf } from "../../support/settings.js";

const doc = settingsOf({
  connections: {
    crm: {
      driver: "http",
      baseUrl: "https://crm.example.invalid",
      auth: { header: "Authorization", secret: "tickets" },
    },
    plain: { driver: "mcp", url: "https://plain.example.invalid" },
  },
});
const form = (fields: Partial<ConnectionForm>): ConnectionForm => ({
  ...emptyForm,
  name: "tickets",
  url: "https://t.example.invalid",
  ...fields,
});

test("the entry written names the URL under the key its driver reads, and the header and secret when it sends one", () => {
  expect(entryOf(form({ kind: "mcp" }), undefined)).toEqual({ driver: "mcp", url: "https://t.example.invalid" });
  expect(entryOf(form({ kind: "http" }), undefined)).toEqual({ driver: "http", baseUrl: "https://t.example.invalid" });
  expect(entryOf(form({ kind: "mcp", header: "X-Key" }), "tickets")).toEqual({
    driver: "mcp",
    url: "https://t.example.invalid",
    auth: { header: "X-Key", secret: "tickets" },
  });
  expect(entryOf(form({ kind: "http" }), "s")).toEqual({
    driver: "http",
    baseUrl: "https://t.example.invalid",
    auth: { header: "Authorization", secret: "s" },
  });
});

test("an edited connection's form holds its kind, URL and header but never a secret", () => {
  expect(formOf("crm", { driver: "http", baseUrl: "b", auth: { header: "X-Key", secret: "s" } })).toEqual({
    kind: "http",
    name: "crm",
    url: "b",
    secret: "",
    header: "X-Key",
  });
  expect(formOf("m", { driver: "mcp", url: "u" })).toEqual({ ...emptyForm, name: "m", url: "u" });
  expect(secretNameOf("crm", { driver: "http", baseUrl: "b", auth: { header: "h", secret: "crm-token" } })).toBe(
    "crm-token",
  );
  expect(secretNameOf("crm", { driver: "http", baseUrl: "b" })).toBe("crm");
  expect(secretNameOf("new", undefined)).toBe("new");
});

test("the browser refuses an empty name, one breaking the server's rule, an empty URL", () => {
  expect(formErrors(form({ name: "", url: "" }), doc, undefined)).toEqual({
    name: "Enter a name.",
    url: "Enter a URL.",
  });
  expect(formErrors(form({ name: "bad name!" }), doc, undefined)).toEqual({
    name: "Use letters, digits, hyphens and underscores.",
  });
  expect(formErrors(form({ name: "two words" }), doc, undefined)).toEqual({
    name: "Use letters, digits, hyphens and underscores.",
  });
  expect(formErrors(form({ name: "Mixed_Case-9" }), doc, undefined)).toEqual({});
});

test("a name another entry names as its secret is refused when the secret would be kept under it, set or not", () => {
  // `crm` names the secret `tickets`, which the server need not hold: the document alone takes the name.
  expect(formErrors(form({ secret: "s" }), doc, undefined)).toEqual({
    name: "Connection crm already uses a secret named tickets.",
  });
  expect(formErrors(form({}), doc, undefined)).toEqual({});
  const auth = { header: "Authorization", secret: "tickets" };
  const crm: Connection = { driver: "http", baseUrl: "b", auth };
  // An edited connection gaining its first secret keeps it under its own name, which `crm` already names.
  const gaining = settingsOf({ connections: { tickets: { driver: "mcp", url: "u" }, crm } });
  expect(formErrors(form({ secret: "s" }), gaining, "tickets")).toEqual({
    name: "Connection crm already uses a secret named tickets.",
  });
  const alone = settingsOf({ connections: { tickets: { driver: "mcp", url: "u" } } });
  expect(formErrors(form({ secret: "s" }), alone, "tickets")).toEqual({});
  // One that names a secret already keeps the new value there, under no new name.
  const named = settingsOf({ connections: { tickets: { driver: "mcp", url: "u", auth }, crm } });
  expect(formErrors(form({ secret: "s" }), named, "tickets")).toEqual({});
});
