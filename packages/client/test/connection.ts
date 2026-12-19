import { Socket } from "node:net";

import { onTestFinished, vi } from "vitest";

import { Peer, type Method, type Params } from "@quasit/protocol";

import { callbacks, type ActiveTurns } from "../src/callbacks.js";
import { createClient } from "../src/client.js";

interface Request {
  id: string;
  method: Method;
  params: Params<"session/prompt">;
}

export function connection() {
  const socket = new Socket();
  const sent: Request[] = [];
  vi.spyOn(socket, "write").mockImplementation(chunk => {
    sent.push(JSON.parse(String(chunk)) as Request);
    return true;
  });
  const active: ActiveTurns = new Map();
  const { handlers, update, abortAll } = callbacks(active);
  const peer = new Peer(socket, handlers, update);
  peer.signal.addEventListener("abort", abortAll);
  onTestFinished(() => {
    peer.close();
  });
  const client = createClient(peer, active);
  function receive(...frames: object[]) {
    const text = frames.map(frame => JSON.stringify({ jsonrpc: "2.0", ...frame })).join("\n");
    socket.emit("data", Buffer.from(text + "\n"));
  }
  function last() {
    const frame = sent.at(-1);
    if (!frame) throw new Error("Expected a request");
    return frame;
  }
  return { client, sent, last, receive };
}
