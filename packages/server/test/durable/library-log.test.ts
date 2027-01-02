import { GlobalLogger } from "@dbos-inc/dbos-sdk/internal/telemetry/logs";
import { expect, it } from "vitest";

import { libraryLogger } from "../../dist/durable/library-log.js";
import { SafeFailure } from "../../dist/durable/safe-failure.js";
import type { LogEntry } from "../../dist/server/log-sink.js";

const coded = (code: string) =>
  Object.assign(new Error("postgres://sentinel@db.example", { cause: new Error("sentinel") }), { code });
const refused = coded("ECONNREFUSED");

function logged() {
  const lines: LogEntry[] = [];
  return { lines, logger: libraryLogger(entry => void lines.push(entry)) };
}

it.each([
  ["warn", "library warning"],
  ["error", "library error"],
] as const)("the line of a %s has the code of its error alone", (level, msg) => {
  const { lines, logger } = logged();
  logger[level](refused);
  logger[level]("sentinel", { error: refused, stack: "sentinel" });
  logger[level](coded("sentinel, which is no code"));
  const line = { level, msg };
  expect(lines).toEqual([{ ...line, code: "ECONNREFUSED" }, { ...line, code: "ECONNREFUSED" }, line]);
});

it("tells an error of the library, and not how a run of ours ended", () => {
  const { lines, logger } = logged();
  const library = new GlobalLogger(undefined, { logger });
  library.error(new SafeFailure("timeout"));
  library.error(refused);
  expect(lines).toEqual([{ level: "error", msg: "library error", code: "ECONNREFUSED" }]);
});

it("writes nothing of what is no warning, and nothing without a log", () => {
  const { lines, logger } = logged();
  logger.info("sentinel");
  logger.debug("sentinel");
  libraryLogger(undefined).error(refused);
  expect(lines).toEqual([]);
});

it("does not throw if the log does", () => {
  const logger = libraryLogger(() => {
    throw new Error("Full");
  });
  expect(() => {
    logger.warn(refused);
  }).not.toThrow();
});
