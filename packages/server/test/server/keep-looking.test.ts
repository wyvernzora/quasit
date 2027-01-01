import { expect, it } from "vitest";

import { keepLooking } from "../../dist/server/keep-looking.js";

it("looks again at once after a look during which it was woken", async () => {
  const first = Promise.withResolvers<number>();
  let count = 0;
  const looking = keepLooking(() => (count++ ? Promise.resolve(60_000) : first.promise));
  looking.look();
  first.resolve(60_000);
  await expect.poll(() => count).toBe(2);
  await looking.stop();
  expect(count).toBe(2);
});
