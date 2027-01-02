import { expect, onTestFinished, test, vi } from "vitest";

import { runDetail } from "../../src/notifications/details.js";
import { savedApi, workspaceOf } from "../support/saved-api.js";
import { calledAs, toldRun } from "../support/told-runs.js";

test("a failed run's detail is its first call to fail and the tool's text, or else what its page says of its end", () => {
  const failed = (path: string, name: string, errorText?: string, finishedAt?: number) =>
    calledAs(path, {
      name,
      driver: "mcp",
      status: "failed",
      error: "tool",
      ...(errorText && { errorText }),
      ...(finishedAt && { finishedAt }),
    });
  const calls = [failed("0/0", "mail/send", "503 Service Unavailable"), failed("0/1", "mail/list")];
  const root = calledAs("0", { status: "failed", error: "tool", children: calls });
  const told = (...called: (typeof root)[]) => toldRun({ status: "failed" }, { tree: { calls: called } });
  expect(runDetail(told(root))).toBe("mail/send: 503 Service Unavailable");
  expect(runDetail(told({ ...root, children: [] }))).toBe("support/route: tool");
  const later = failed("0/0", "mail/send", "503", 300);
  expect(runDetail(told(later, failed("0/1", "mail/list", "404", 299)))).toBe("mail/list: 404");
  expect(runDetail(told(later, failed("0/1", "mail/list", "404", 300)))).toBe("mail/send: 503");
  expect(runDetail(told(later, failed("0/1", "mail/list", "404")))).toBe("mail/send: 503");
  expect(runDetail(told())).toBe("The run ended before its first call.");
  expect(runDetail("gone")).toBe("The run is not there any more.");
});

/** The details of these runs on a page that somebody looks at, which asks for them each time that it is drawn. */
async function opened(wanted: { runs: string[] }) {
  vi.useFakeTimers();
  savedApi({ "/v2/workspace": () => Response.json(workspaceOf()) });
  const page = { visibilityState: "visible" };
  vi.stubGlobal("document", page);
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const { ApiError } = await import("../../src/api/client.js");
  const { detailReader } = await import("../../src/notifications/details.js");
  const read = vi.fn((runId: string) => Promise.resolve(runId + " failed"));
  const details = detailReader(read);
  onTestFinished(
    details.subscribe(() => {
      details.want(wanted.runs);
    }),
  );
  return { page, read, details, busy: new ApiError(503, "busy", undefined) };
}

test("the runs that are wanted are read one after the other, each once, and one that is not any more is not", async () => {
  const wanted = { runs: ["a", "b", "c"] };
  const { read, details } = await opened(wanted);
  const first = Promise.withResolvers<string>();
  read.mockReturnValueOnce(first.promise);
  await vi.advanceTimersByTimeAsync(0);
  expect(read.mock.calls).toEqual([["a"]]);
  wanted.runs = ["a", "c"];
  first.resolve("A failed");
  await vi.advanceTimersByTimeAsync(120_000);
  expect(read.mock.calls).toEqual([["a"], ["c"]]);
  expect(details.snapshot().value).toEqual(
    new Map([
      ["a", "A failed"],
      ["c", "c failed"],
    ]),
  );
});

test("a read that fails ends the round and leaves nothing, and the next round is that of the minute", async () => {
  const { read, details } = await opened({ runs: ["a", "b"] });
  read.mockRejectedValueOnce(new Error("offline"));
  await vi.advanceTimersByTimeAsync(55_000);
  expect(read.mock.calls).toEqual([["a"]]);
  expect(details.snapshot()).toEqual({ value: new Map(), error: "offline" });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(read.mock.calls).toEqual([["a"], ["a"], ["b"]]);
});

test("a run that the server was too busy for is asked for again in a moment, and nothing is while the page is hidden", async () => {
  const { page, read, busy } = await opened({ runs: ["a", "b"] });
  read.mockRejectedValueOnce(busy).mockRejectedValueOnce(busy);
  await vi.advanceTimersByTimeAsync(900);
  expect(read.mock.calls).toEqual([["a"]]);
  await vi.advanceTimersByTimeAsync(200);
  expect(read.mock.calls).toEqual([["a"], ["a"]]);
  page.visibilityState = "hidden";
  await vi.advanceTimersByTimeAsync(120_000);
  expect(read).toHaveBeenCalledTimes(2);
  page.visibilityState = "visible";
  await vi.advanceTimersByTimeAsync(5_000);
  expect(read.mock.calls).toEqual([["a"], ["a"], ["a"], ["b"]]);
});
