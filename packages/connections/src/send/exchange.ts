import { addAbortListener } from "node:events";
import { request as httpRequest, type ClientRequest, type IncomingMessage, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Socket } from "node:net";
import type { Readable } from "node:stream";

import { connected } from "./connected.js";
import { decoded } from "./decoding.js";
import { UnansweredError } from "./failure.js";
import type { RequestGuard } from "./guard.js";
import { webResponse } from "./response.js";

export interface Content extends RequestGuard {
  readonly body: string | undefined;
  readonly signal: AbortSignal;
}

/** One request and its answer. Nothing in here begins a second one. */
export class Exchange {
  readonly #request: ClientRequest;
  readonly #content: Content;
  readonly #assigned = Promise.withResolvers<Socket>();
  readonly #answered = Promise.withResolvers<Response>();
  readonly #failed = Promise.withResolvers<never>();
  readonly #ended = Promise.withResolvers<undefined>();
  readonly #abortListener: Disposable;
  #hasFailed = false;
  #isConnected = false;
  #isWritten = false;
  #body: Readable | undefined;

  /** Resolves once the request has no socket, and can get none. */
  readonly ended = this.#ended.promise;

  constructor(options: RequestOptions, content: Content) {
    this.#content = content;
    this.#failed.promise.catch(() => undefined);
    this.#request = (options.protocol === "https:" ? httpsRequest : httpRequest)(options);
    // Node would leave out all headers past the thousandth without a word. Its parser still takes no more than 16 KB.
    this.#request.maxHeadersCount = 0;
    this.#request.once("socket", socket => {
      this.#watch(socket);
    });
    this.#request.once("response", response => {
      this.#receive(response);
    });
    this.#request.on("error", this.#lose);
    this.#request.once("close", () => {
      this.#lose(new Error("The connection was closed without an answer"));
      this.#ended.resolve(undefined);
    });
    this.#abortListener = addAbortListener(content.signal, () => {
      this.#abort();
    });
  }

  /** The answer once its headers are there. */
  async answer(): Promise<Response> {
    const { signal, check } = this.#content;
    try {
      const socket = await this.#unlessFailed(this.#assigned.promise);
      await this.#unlessFailed(connected(socket));
      this.#isConnected = true;
      signal.throwIfAborted();
      await this.#unlessFailed(check?.(signal));
      this.#write(socket);
    } catch (error) {
      this.#fail(error);
    }
    return this.#unlessFailed(this.#answered.promise);
  }

  /** Nothing is waited for in here, so what was looked at last still holds at the first byte. */
  #write(socket: Socket) {
    const { handOff, body } = this.#content;
    this.#refuseStopped(socket);
    handOff?.();
    this.#refuseStopped(socket);
    this.#isWritten = true;
    this.#request.end(body);
    socket.off("data", this.#lose);
  }

  #refuseStopped(socket: Socket) {
    this.#content.signal.throwIfAborted();
    if (socket.destroyed) {
      throw new Error("The connection was lost before the request");
    }
  }

  #watch(socket: Socket) {
    if (this.#hasFailed) {
      this.#request.destroy();
      return;
    }
    // What a server says before it was asked is no answer. Node tells of it only once the headers are whole.
    socket.once("data", this.#lose);
    this.#assigned.resolve(socket);
  }

  #receive(response: IncomingMessage) {
    if (!this.#isWritten) {
      this.#lose(undefined);
      return;
    }
    try {
      this.#answered.resolve(this.#webResponse(response));
    } catch (error) {
      this.#body = undefined;
      this.#fail(error);
    }
  }

  #webResponse(response: IncomingMessage) {
    const body = decoded(response);
    this.#body = body;
    // Whoever reads the body is told by it.
    body.on("error", () => undefined);
    body.once("close", () => {
      this.#abortListener[Symbol.dispose]();
    });
    const { statusCode: status = 0, rawHeaders, socket } = response;
    response.once("end", () => {
      // After a 421 the server does not answer for this origin on this connection, so the next request takes another.
      // And a server that answered before it had the whole request may never take the rest.
      if (status === 421 || !this.#request.writableFinished) {
        socket.destroy();
      }
    });
    return webResponse(this.#request.method, { status, headers: pairs(rawHeaders), body });
  }

  #unlessFailed<T>(work: T) {
    return Promise.race([this.#failed.promise, work]);
  }

  #abort() {
    const reason: unknown = this.#content.signal.reason;
    if (this.#body) {
      this.#body.destroy(reason as Error);
    } else {
      this.#fail(reason);
    }
  }

  readonly #lose = (problem: unknown) => {
    const isIdle = this.#isConnected && !this.#isWritten;
    this.#fail(isIdle ? new Error("The connection was lost before the request") : problem);
  };

  /** Does nothing once there is an answer. */
  #fail(error: unknown) {
    if (this.#body || this.#hasFailed) {
      return;
    }
    this.#hasFailed = true;
    this.#failed.reject(this.#isWritten ? new UnansweredError(error) : error);
    this.#abortListener[Symbol.dispose]();
    // Without a socket it waits for one and is destroyed then, since Node would leave a socket half connected to others.
    if (this.#request.socket) {
      this.#request.destroy();
    }
  }
}

/** Node's list of raw headers holds each value behind its name. */
function* pairs(raw: readonly string[]) {
  for (let index = 1; index < raw.length; index += 2) {
    yield [raw[index - 1] ?? "", raw[index] ?? ""] as const;
  }
}
