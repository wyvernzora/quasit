import type { Socket } from "node:net";

import { codes, QuasitError, disconnected } from "./errors.js";
import { MAX_FRAME } from "./limits.js";
import { validator } from "./validator.js";
import type { Frame } from "./wire.generated.js";

const envelope = validator<Frame>("frame.json");

/**
 * Write one newline-delimited message. Reject oversized frames before sending
 * and disconnect a stalled reader once its buffered writes exceed four frame limits.
 */
export function writeFrame(socket: Socket, message: unknown) {
  const line = JSON.stringify(message) + "\n";
  const length = Buffer.byteLength(line);
  if (length > MAX_FRAME) throw new QuasitError(codes.limit, "Frame too large");
  if (socket.writableLength + length > 4 * MAX_FRAME) {
    socket.destroy();
    throw disconnected();
  }
  socket.write(line);
}

/**
 * Reassemble complete messages across arbitrary socket chunks. Count bytes
 * before decoding so a split UTF-8 character is valid but malformed input fails.
 */
export class FrameReader {
  private readonly decoder = new TextDecoder("utf8", { fatal: true });
  private readonly fragments: Buffer[] = [];
  private bytes = 0;
  clear() {
    this.fragments.length = 0;
    this.bytes = 0;
  }

  *read(chunk: Buffer): Generator<Frame> {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const part = chunk.subarray(start, end < 0 ? chunk.length : end);
      this.bytes += part.length;
      if (this.bytes >= MAX_FRAME) throw new QuasitError(codes.limit, "Frame too large");
      this.fragments.push(part);
      if (end < 0) return;
      const line = this.decoder.decode(Buffer.concat(this.fragments, this.bytes));
      this.clear();
      start = end + 1;
      yield envelope.parse(JSON.parse(line));
    }
  }
}
