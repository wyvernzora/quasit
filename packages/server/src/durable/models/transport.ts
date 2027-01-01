import { type OutgoingRequest, type Sender, UnansweredError } from "@quasit/connections";
import type { ModelTransport, TransportEnd } from "@quasit/driver-inference";

/** As long as Node's `fetch` waits for an answer to begin, and for more of its body. */
const longestSilenceMs = 300_000;

/** What the one request of an attempt has to pass. */
export interface RequestGate extends Pick<OutgoingRequest, "onEnd"> {
  /** Aborts when nobody waits for the answer any more. */
  readonly signal: AbortSignal;
  /** Waited for once the connection is ready. */
  readonly check: (signal: AbortSignal) => Promise<void>;
  /** Called right before the first byte. */
  readonly handOff: () => void;
  /** Gets why the request was not sent, before the provider's library does. It can hold that back until `signal` aborts. */
  readonly refused: (reason: unknown, signal: AbortSignal) => Promise<never>;
}

export interface GuardedTransport extends ModelTransport {
  /**
   * Call it once the provider's library is done. Ends the answer, which a library can leave open after an error in it,
   * and resolves once nothing more can be charged.
   */
  readonly leave: () => Promise<void>;
}

interface Sending {
  readonly request: Request;
  readonly signal: AbortSignal;
  readonly gate: RequestGate;
  readonly onRefusal: (refusal: Error) => void;
}

/**
 * Sends the one request of an attempt and keeps what became of it, which a provider's library tells in many ways or not
 * at all. Another of the same attempt is refused, since it would be neither charged nor recorded.
 */
export function guardedTransport(sender: Pick<Sender, "send">, gate: RequestGate): GuardedTransport {
  let end: TransportEnd = "unasked";
  const onRefusal = (refusal: Error) => {
    end = { refusal };
  };
  const { check, refusalOfCheck } = remembering(gate);
  const left = new AbortController();
  return {
    end: () => end,
    leave: async () => {
      left.abort();
      await refusalOfCheck();
    },
    fetch: async (input, init) => {
      if (end !== "unasked") {
        throw new Error("An attempt sends one request");
      }
      end = "unsent";
      const request = new Request(input, init);
      const signal = AbortSignal.any([gate.signal, request.signal, left.signal]);
      try {
        const response = await send(sender, { request, signal, gate: { ...gate, check }, onRefusal });
        end = "answered";
        return watched(response, () => {
          // A library also ends what it has read enough of, such as after an error in the answer.
          end = signal.aborted ? end : "lost";
        });
      } catch (error) {
        if (error instanceof UnansweredError) {
          end = "lost";
          throw error;
        }
        // The connection can be lost while the check still goes on, which can charge or refuse the request all the same.
        return gate.refused((await refusalOfCheck()) ?? error, signal);
      }
    },
  };
}

/** The check, and what it refused with if it did, which waits for it to settle. */
function remembering(gate: RequestGate) {
  let refusal: Promise<unknown> | undefined;
  const check: RequestGate["check"] = signal => {
    const checking = gate.check(signal);
    refusal = checking.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    return checking;
  };
  return { check, refusalOfCheck: () => refusal };
}

async function send(sender: Pick<Sender, "send">, { request, signal, gate, onRefusal }: Sending) {
  const refuse = (refusal: unknown): never => {
    // What ends with its signal is refused nothing.
    if (!signal.aborted) {
      onRefusal(refusal as Error);
    }
    throw refusal;
  };
  const silence = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const handOff = () => {
    try {
      gate.handOff();
    } catch (error) {
      refuse(error);
    }
    timer = giveUpSilent(silence);
    return undefined;
  };
  const { method, headers, url } = request;
  const body = request.body ? new Uint8Array(await request.arrayBuffer()) : undefined;
  const ending = AbortSignal.any([signal, silence.signal]);
  const outgoing = { method, headers, signal: ending, onEnd: gate.onEnd, ...(body && { body }) };
  try {
    return await sender.send(new URL(url), outgoing, handOff, given => gate.check(given).catch(refuse));
  } finally {
    clearTimeout(timer);
  }
}

function giveUpSilent(silence: AbortController) {
  return setTimeout(() => {
    silence.abort(new Error("The answer timed out"));
  }, longestSilenceMs);
}

/** The next piece of a body. One that stays silent is given up, which also ends its connection. */
async function readInTime(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const silence = new AbortController();
  // The read then ends as at the end of the body.
  silence.signal.addEventListener("abort", () => void reader.cancel());
  const timer = giveUpSilent(silence);
  try {
    const piece = await reader.read();
    silence.signal.throwIfAborted();
    return piece;
  } finally {
    clearTimeout(timer);
  }
}

/** The same response, which tells of a body that breaks off or falls silent before whoever reads it hears of that. */
function watched(response: Response, onBreak: () => void): Response {
  const body = response.body as ReadableStream<Uint8Array> | null;
  if (!body) {
    return response;
  }
  const reader = body.getReader();
  const pull = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
    const { done, value } = await readInTime(reader).catch((error: unknown) => {
      onBreak();
      throw error;
    });
    if (done) {
      controller.close();
    } else {
      controller.enqueue(value);
    }
  };
  const passed = new ReadableStream({ pull, cancel: reason => reader.cancel(reason) }, { highWaterMark: 0 });
  return new Response(passed, response);
}
