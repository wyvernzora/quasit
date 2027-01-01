import type { ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";

import { expect, it } from "vitest";

import { requestSender } from "@quasit/connections";

import { serve } from "../support/server.js";

/** Send one request to a server that answers with `respond`. */
async function answered(respond: (response: ServerResponse) => unknown, method = "GET") {
  const { url } = await serve("http", (_, response) => {
    respond(response);
  });
  const signal = AbortSignal.timeout(5000);
  return requestSender().send(url("/"), { method, headers: new Headers(), signal });
}

const raw = (...parts: (string | Buffer)[]) =>
  async function write({ socket }: ServerResponse) {
    for (const part of parts) {
      socket?.write(part);
      await delay(20);
    }
    socket?.end();
  };

const text = "Où est mon colis ? 📦";
const bytes = Buffer.from(text);
const encoded = (encoding: string, body: Buffer) => (response: ServerResponse) =>
  response.writeHead(200, { "content-encoding": encoding, "content-length": body.length }).end(body);

it.each([
  ["gzip", encoded("gzip", gzipSync(text))],
  [
    "a gzip error",
    (response: ServerResponse) => response.writeHead(500, { "content-encoding": "gzip" }).end(gzipSync(text)),
  ],
  ["brotli", encoded("br", brotliCompressSync(text))],
  ["deflate", encoded("deflate", deflateSync(text))],
  ["two encodings", encoded("deflate, gzip", gzipSync(deflateSync(text)))],
  ["gzip and an empty element", encoded("gzip,", gzipSync(text))],
  ["gzip twice and an empty element between", encoded("gzip, ,gzip", gzipSync(gzipSync(text)))],
  [
    "gzip that two thousand headers come before",
    raw(`HTTP/1.1 200 OK\r\n${"a:\r\n".repeat(2000)}Content-Encoding: gzip\r\n\r\n`, gzipSync(text)),
  ],
  ["an encoding it does not know", encoded("identity", bytes)],
  // Cut inside the last character.
  [
    "split characters",
    raw(
      `HTTP/1.1 200 OK\r\nContent-Length: ${String(bytes.length)}\r\n\r\n`,
      bytes.subarray(0, -2),
      bytes.subarray(-2),
    ),
  ],
])("reads a body of %s", async (_, respond) => {
  const response = await answered(respond);
  await expect(response.text()).resolves.toBe(text);
});

it.each([
  ["a length it does not reach", raw("HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\n", "true")],
  [
    "a length it does not reach, on a closing connection",
    raw("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 9\r\n\r\n", "true"),
  ],
  ["chunks without the last", raw("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n", "4\r\ntrue\r\n")],
  ["a broken chunk", raw("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n", "4\r\ntrue\r\n", "zz\r\n")],
  ["a gzip stream that is cut inside whole framing", encoded("gzip", gzipSync(text).subarray(0, -9))],
])("fails a body of %s", async (_, respond) => {
  const response = await answered(respond);
  expect(response.status).toBe(200);
  await expect(response.text()).rejects.toThrow();
});

it.each([
  ["the answer to a HEAD", "HEAD", "200 OK", "Content-Encoding: gzip\r\nContent-Length: 9\r\n"],
  ["a 204", "GET", "204 No Content", ""],
  ["a 205", "GET", "205 Reset Content", "Content-Length: 0\r\n"],
  ["a 304", "GET", "304 Not Modified", "Content-Length: 9\r\n"],
])("reads no body of %s", async (_, method, status, headers) => {
  const response = await answered(({ socket }) => socket?.write(`HTTP/1.1 ${status}\r\n${headers}\r\n`), method);
  expect(response.status).toBe(Number.parseInt(status));
  expect(response.body).toBeNull();
});

it("lets go of the connection of a 205 that the server leaves open", async () => {
  const closed = Promise.withResolvers<string>();
  await answered(({ socket }) => {
    socket?.on("close", () => {
      closed.resolve("closed");
    });
    socket?.write("HTTP/1.1 205 Reset Content\r\n\r\n");
  });
  expect(await Promise.race([closed.promise, delay(2000).then(() => "open")])).toBe("closed");
});

it("takes an answer that comes in parts and after others that are not final", async () => {
  const final = ["HTTP/1.1 200 OK\r\nContent-", "Length: 4\r\n\r\ntrue"];
  const response = await answered(raw("HTTP/1.1 100 Continue\r\n\r\n", "HTTP/1.1 103 Early Hints\r\n\r\n", ...final));
  await expect(response.text()).resolves.toBe("true");
});

it("reads an empty body whose headers name an encoding", async () => {
  const response = await answered(encoded("gzip", Buffer.alloc(0)));
  await expect(response.text()).resolves.toBe("");
});

it("refuses a status that is none and lets go of its connection", async () => {
  const closed = Promise.withResolvers<string>();
  const failing = answered(({ socket }) => {
    socket?.on("close", () => {
      closed.resolve("closed");
    });
    socket?.write("HTTP/1.1 999 Odd\r\nContent-Length: 9\r\n\r\n");
  });
  await expect(failing).rejects.toThrow();
  expect(await Promise.race([closed.promise, delay(2000).then(() => "open")])).toBe("closed");
});

it("gives each part of a body as it arrives, whether encoded or not", async () => {
  for (const encoding of ["identity", "gzip"]) {
    const rest = Promise.withResolvers<undefined>();
    const parts = ["one ", "two"].map(part => (encoding === "gzip" ? gzipSync(part) : Buffer.from(part)));
    const response = await answered(async out => {
      out.writeHead(200, { "content-encoding": encoding }).write(parts[0]);
      await rest.promise;
      out.end(parts[1]);
    });
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
    await expect(reader?.read()).resolves.toEqual({ done: false, value: "one " });
    rest.resolve(undefined);
    await expect(reader?.read()).resolves.toEqual({ done: false, value: "two" });
  }
});

it("takes no more of a body than its reader asks for", async () => {
  let written = 0;
  const response = await answered(out => {
    const chunk = Buffer.alloc(65536);
    const pump = () => {
      while (written < 64 * 1048576 && out.write(chunk)) {
        written += chunk.length;
      }
    };
    out.on("drain", pump);
    pump();
  });
  await response.body?.getReader().read();
  await delay(500);
  expect(written).toBeLessThan(16 * 1048576);
});

it.each([
  ["before it is read", false],
  ["while a read waits for more", true],
])("lets go of the connection of a body that is cancelled %s", async (_, reads) => {
  const closed = Promise.withResolvers<string>();
  const response = await answered(out => {
    out.on("close", () => {
      closed.resolve("closed");
    });
    out.writeHead(200).write("part");
  });
  const reader = response.body?.getReader();
  if (reads) {
    await reader?.read();
    void reader?.read();
  }
  await reader?.cancel();
  expect(await Promise.race([closed.promise, delay(2000).then(() => "open")])).toBe("closed");
});
