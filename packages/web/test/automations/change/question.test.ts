import { expect, onTestFinished, test, vi } from "vitest";

import { buttonTag, markup } from "../../support/markup.js";
import { savedApi } from "../../support/saved-api.js";

test("a question waits while the command that it led to is not settled", async () => {
  savedApi({ "/v2/workspace": () => new Promise(() => undefined) });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { Question } = await import("../../../src/automations/change/question.js");
  const { startRun } = await import("../../../src/saved/command.js");
  const ignored = () => undefined;
  const words = { title: "Go on?", text: "It goes on.", yes: "Go on", no: "Not now", what: "it went on" };
  const waiting = () => {
    const html = markup(Question, { ...words, action: "go", onYes: ignored, onNo: ignored });
    return [words.yes, words.no].map(label => buttonTag(html, label)?.includes('aria-disabled="true"'));
  };
  expect(waiting()).toEqual([false, false]);
  void startRun("go", { kind: "automation", automationId: "w1" });
  expect(waiting()).toEqual([true, true]);
});
