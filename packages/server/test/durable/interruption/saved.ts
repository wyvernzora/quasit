import { stepNameForm } from "../../../dist/durable/journal/open.js";

const { epoch, protocol } = stepNameForm;

/** The digest of a subject, which one letter stands for. */
export const digestOf = (letter: string) => letter.repeat(42) + "A";

/** The name of a step of this server, with the tag that is in it. */
export const nameOf = (tag: string, path: string, digest = digestOf("a")) =>
  [epoch, protocol, path, tag, digest].join(":");
