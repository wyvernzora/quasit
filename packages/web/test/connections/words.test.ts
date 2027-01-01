import { expect, test } from "vitest";

import { checkedText, listedText } from "../../src/connections/words.js";

test("a connection is said to work only once its tools were told", () => {
  const unread = { state: "unknown" } as const;
  expect(checkedText("09:30", "mail", { state: "working" }, "mail")).toBe("Checked again at 09:30: mail works.");
  expect(checkedText("09:30", "mail", unread, "mail")).toBe("Could not check mail: its tools could not be read.");
  expect(listedText("mail", unread, 0)).toBe("Added mail, but could not check it: its tools could not be read.");
});
