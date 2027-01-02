import type { ReactElement } from "react";
import { assert, expect, onTestFinished, test, vi } from "vitest";

import type { CursorChoiceRequest, CursorObservation, SavedWorkflowState } from "@quasit/api/internal";

import { buttonTag, markup, textOf } from "../support/markup.js";
import { headsOf, refusal } from "../support/saved-api.js";
import { openedSettings, workflowOf } from "../support/settings-api.js";

type Cursor = NonNullable<SavedWorkflowState["source"]>["cursor"];
type StreamPart = NonNullable<Cursor["changed"]>[number];

const polled = workflowOf({ producer: { kind: "poll", taskId: "watch", everyMs: 60_000 } });

const observedAs = (live: string) => ({ live, cursorRevision: "3" }) as CursorObservation;
const changedAs = (live: string, requires: "clear" | "choice", changed: StreamPart[]): Cursor => ({
  ...{ state: "changed", requires, changed, observed: observedAs(live) },
});

/** A page that has read how the source of its workflow stands, which a test changes, and what the server is sent. */
async function opened(cursor: Cursor, answer?: () => Response) {
  const server = { cursor, isDown: false, sent: [] as CursorChoiceRequest[] };
  await openedSettings({ workflows: [polled] }, undefined, {
    "/v2/workflows/state": () =>
      server.isDown
        ? refusal(503)
        : Response.json({ workflows: [{ workflowId: "w1", source: { cursor: server.cursor } }] }),
    "/v2/workflows/w1/cursor": body => {
      server.sent.push(JSON.parse(body) as CursorChoiceRequest);
      return answer?.() ?? Response.json({ state: "completed", result: {}, heads: headsOf() });
    },
  });
  const { workflowStates } = await import("../../src/notifications/workflow-states.js");
  const web = await import("../../src/workflow/source-choice.js");
  onTestFinished(workflowStates.subscribe(() => undefined));
  const note = () => markup(web.SourceChoice, { workflow: polled });
  const shows = (text: string) =>
    vi.waitFor(() => {
      expect(textOf(note())).toContain(text);
    });
  await shows("The source of nightly was changed");
  return { ...web, server, note, shows, workflowStates };
}

test.each([
  ["clear", false],
  ["choice", true],
] as const)("where a %s is required, whether it is offered to go on is %s", async (requires, isOffered) => {
  const { note } = await opened(changedAs("a1", requires, ["account", "sourceClosureDigest"]));
  expect(textOf(note())).toContain("the accounts that it reads with and the task or something that it calls");
  expect(buttonTag(note(), "Start anew")).toBeDefined();
  expect(buttonTag(note(), "Go on where it was") !== undefined).toBe(isOffered);
  expect(textOf(note()).includes("so it can only start anew")).toBe(!isOffered);
});

test.each([
  ["clear", {}],
  ["keep", { attestedCompatible: true }],
] as const)("to %s sends what was seen when it was asked, attested to be kept alone", async (choice, attested) => {
  const { server, shows, useSourceQuestion, workflowStates } = await opened(changedAs("a1", "choice", ["format"]));
  let asked: ReactElement<{ readonly onYes: () => void }> | undefined;
  const Pressed = () => {
    const { question, ask } = useSourceQuestion(polled);
    if (!question) {
      ask({ choice, observed: observedAs("a1") });
    }
    asked = question;
    return question;
  };
  markup(Pressed, {});
  assert(asked);
  server.cursor = changedAs("a2", "choice", ["contract"]);
  workflowStates.refresh();
  await shows("its output schema");
  expect(server.sent).toEqual([]);
  asked.props.onYes();
  await vi.waitFor(() => {
    const requestId = server.sent[0]?.requestId;
    expect(server.sent).toEqual([{ requestId, choice, observed: observedAs("a1"), ...attested }]);
  });
});

test.each([
  ["was read", false, /was not applied\. Something changed meanwhile\. The page shows how it is now\.$/],
  ["could not be read", true, /Something changed meanwhile\. The page may not show how it is now\.$/],
] as const)(
  "a choice about what is not there any more is not applied, and what is there %s",
  async (_, isDown, text) => {
    const { server, chooseSource, chosenText, note } = await opened(changedAs("a1", "choice", ["format"]), () =>
      refusal(409, "stale"),
    );
    server.cursor = changedAs("a2", "clear", ["destination"]);
    server.isDown = isDown;
    const { settled, reading } = await chooseSource("w1", { choice: "keep", observed: observedAs("a1") });
    expect(chosenText(polled, "keep", settled, await reading)).toMatch(text);
    expect(textOf(note()).includes("so it can only start anew")).toBe(!isDown);
    expect(server.sent).toHaveLength(1);
  },
);
