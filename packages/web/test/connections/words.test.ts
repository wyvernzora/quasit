import { expect, test } from "vitest";

import { checkedText, listedText } from "../../src/connections/words.js";

test("a connection is said to work only once its tools were told", () => {
  const unread = { state: "unknown" } as const;
  expect(checkedText("09:30", "mail", { state: "working" }, "mail")).toBe("Checked again at 09:30: mail works.");
  expect(checkedText("09:30", "mail", unread, "mail")).toBe("Could not check mail: its tools could not be read.");
  expect(listedText("mail", unread, 0)).toBe("Added mail, but could not check it: its tools could not be read.");
});

test("each reason why no tools are listed has words of its own, and the toast says what to do", () => {
  const codes = ["unreachable", "refused", "timeout", "no_answer", "unanswered", "unlisted"];
  const texts = codes.map(code => listedText("mail", { state: "broken", reason: "", code }, 0, "key"));
  expect(new Set(texts).size).toBe(codes.length);
  expect(texts[1]).toBe(
    "Added mail, but the service refused the server. Set the secret key again, and check that its account may use this service.",
  );
  const withoutSecret = checkedText("09:30", "mail", { state: "broken", reason: "", code: "refused" }, undefined);
  expect(withoutSecret).toBe("Checked again at 09:30: the service refused the server. Edit mail and give it a secret.");
});
