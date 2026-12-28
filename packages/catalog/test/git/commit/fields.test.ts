import { expect, it } from "vitest";

import { identityRule, messageRule } from "@quasit/catalog";

const trimmed = "Expected no white space or . , : ; \" \\ ' at either end, which some versions of git drop";

it.each([
  ["Publisher", undefined],
  ["", "Expected text"],
  ["A <b>", "Expected no control character, < or >"],
  ["A\ud800", "Expected well-formed Unicode text with no noncharacter"],
  ["Jo Jr.", trimmed],
])("answers the rule the identity %j breaks", (value, rule) => {
  expect(identityRule(value)).toBe(rule);
});

it.each([
  ["Change the route\n", undefined],
  ["", "Expected text"],
  ["a\0b", "Expected no NUL"],
  ["A￿", "Expected well-formed Unicode text with no noncharacter"],
])("answers the rule the message %j breaks", (message, rule) => {
  expect(messageRule(message)).toBe(rule);
});
