import { expect, test } from "vitest";

import { parse } from "../../src/serve/arguments.js";

test.each([
  [["serve"], { hold: false, graceSeconds: 25 }],
  [["serve", "--hold", "--grace-seconds", "0"], { hold: true, graceSeconds: 0 }],
  [["serve", "--grace-seconds", "2147423"], { hold: false, graceSeconds: 2147423 }],
  [
    ["serve", "--health-port", "0", "--api-port", "65535"],
    { hold: false, graceSeconds: 25, healthPort: 0, apiPort: 65535 },
  ],
])("%j is accepted", (args, options) => {
  expect(parse(args)).toEqual(options);
});

test.each([
  [["serve", "extra"]],
  [["serve", "--verbose", "1"]],
  [["serve", "--hold", "--hold"]],
  [["serve", "--hold", "yes"]],
  [["serve", "--grace-seconds"]],
  [["serve", "--grace-seconds", "1.5"]],
  [["serve", "--grace-seconds", "2147424"]],
  [["serve", "--health-port", "-1"]],
  [["serve", "--api-port", "65536"]],
])("%j is a usage error", args => {
  expect(parse(args)).toBeUndefined();
});
