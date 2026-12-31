import ts from "typescript";
import { expect, it } from "vitest";

import { withoutExcerpts } from "../src/excerpts.js";

interface Template {
  readonly code: number;
  readonly message: string;
}

/** Every message that the compiler has, which its declarations do not tell of. */
const templates = Object.values((ts as unknown as { Diagnostics: Record<string, Template> }).Diagnostics);

/** Those whose arguments outside quotes are numbers alone. */
const counted = [
  ...[1278, 1279, 1533, 2314, 2317, 2554, 2555, 2558, 2575, 2618, 2619, 2620, 2621, 2623, 2624, 2625, 2626, 2627],
  ...[2707, 2743, 2772, 2794, 2849, 8026, 8027],
];
/** Those that a check of types never says: of options, files, declarations that are written, builds and editors. */
const unsaid = [
  ...[1393, 1394, 1395, 1396, 1397, 1398, 2208, 2725, 2876, 4023, 4026, 4029, 4038, 4041, 4050, 4053, 4058, 4061],
  ...[4068, 4071, 4076, 4084, 4095, 4098, 5012, 5024, 5033, 5073, 5080, 5081, 6023, 6026, 6029, 6046, 6051, 6054],
  ...[6082, 6095, 6098, 6119, 6164, 6194, 6202, 6217, 6219, 6231, 6259, 6260, 6261, 6355, 6356, 6402, 6417, 6418],
  ...[6420, 6913, 6915, 7035, 9027, 9028, 9029, 18000, 90013, 90055, 90056, 90057, 90058, 95004, 95007, 95008, 95174],
];
const harmless = new Set([...counted, ...unsaid]);

it.each(["SECRET", "SECRET\nSECRET", '"SECRET" \'SECRET` the following members of SECRET'])(
  "no message of the compiler keeps what it is given, but for those that are given nothing of an author's: %j",
  given => {
    expect(templates.length).toBeGreaterThan(2000);
    const keeping = templates.filter(
      ({ code, message }) =>
        !harmless.has(code) && withoutExcerpts(message.replace(/\{\d\}/g, () => given)).includes("SECRET"),
    );
    expect(keeping).toEqual([]);
  },
);
