import { createElement } from "react";
import { expect, test } from "vitest";

import { NameForm } from "../../../src/task/cases/name-form.js";
import { markup } from "../../support/markup.js";

test("two open forms share no ID of an element", () => {
  const form = {
    ...{ title: "Rename", label: "Name", help: "It is unique.", initial: "late", submit: "Rename" },
    send: () => Promise.resolve(undefined),
    ...{ onSaved: () => undefined, onCancel: () => undefined },
  };
  const TwoForms = () => [NameForm, NameForm].map((Form, index) => createElement(Form, { key: index, ...form }));
  const ids = [...markup(TwoForms, {}).matchAll(/ id="([^"]*)"/g)].map(([, id]) => id);
  expect(ids.length).toBeGreaterThan(0);
  expect(new Set(ids).size).toBe(ids.length);
});
