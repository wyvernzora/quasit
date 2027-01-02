import { expect, it } from "vitest";

import { endingOf, type Ender, type HeldRun, leavingOf, wakingOf } from "../../../dist/durable/ending/decide.js";

const running: HeldRun = { status: "PENDING", claim: "own", queue: "runs", request: undefined, isMarked: false };
const requested = (resolution: "lost" | null) => ({
  request: { runId: "one", actor: "ada", requestedAt: 5, resolution },
});
const cancel: Ender = { by: "cancel" };
const interruption: Ender = { by: "interruption", claim: "own" };

it.each<{ what: string; found: Partial<HeldRun>; ender: Ender; ending: string }>([
  { what: "nobody asked to cancel", found: {}, ender: cancel, ending: "unasked" },
  { what: "whose request is decided", found: requested("lost"), ender: cancel, ending: "unasked" },
  {
    what: "that ended before its request is decided",
    found: { ...requested(null), status: "SUCCESS" },
    ender: cancel,
    ending: "ended",
  },
  // The mark does not end the run, so a request can still do that.
  {
    what: "that is marked and asked to be cancelled",
    found: { ...requested(null), isMarked: true },
    ender: cancel,
    ending: "cancel",
  },
  {
    what: "that another execution marked and has",
    found: { ...requested(null), claim: "another", isMarked: true },
    ender: interruption,
    ending: "disowned",
  },
  {
    what: "that was marked before it was asked to be cancelled",
    found: { ...requested(null), isMarked: true },
    ender: interruption,
    ending: "marked",
  },
  { what: "that is asked to be cancelled", found: requested(null), ender: interruption, ending: "requested" },
  { what: "whose request was decided", found: requested("lost"), ender: interruption, ending: "mark" },
])("$ender.by of a run $what comes to $ending", ({ found, ender, ending }) => {
  expect(endingOf({ ...running, ...found }, ender)).toBe(ending);
});

it.each<{ what: string; found: Partial<HeldRun>; leaving: string }>([
  {
    what: "another execution has, though it is asked to be cancelled",
    found: { ...requested(null), claim: "another" },
    leaving: "disowned",
  },
  { what: "does not execute", found: { status: "ENQUEUED" }, leaving: "disowned" },
  { what: "is asked to be cancelled", found: requested(null), leaving: "requested" },
  { what: "goes on after its request was decided", found: requested("lost"), leaving: "leave" },
])("for a wait, a run that $what comes to $leaving", ({ found, leaving }) => {
  expect(leavingOf({ ...running, ...found }, "own")).toBe(leaving);
});

const atRest = { status: "ENQUEUED", claim: null, queue: "waiting-runs" };

it.each<{ what: string; found: Partial<HeldRun>; waking: string }>([
  { what: "is asked to be cancelled", found: requested(null), waking: "requested" },
  { what: "was cancelled as it waited", found: { ...requested("lost"), status: "CANCELLED" }, waking: "away" },
  { what: "was put back on its queue", found: { queue: "runs" }, waking: "away" },
  { what: "waits", found: requested("lost"), waking: "wake" },
])("to go on, a run that $what comes to $waking", ({ found, waking }) => {
  expect(wakingOf({ ...running, ...atRest, ...found })).toBe(waking);
});
