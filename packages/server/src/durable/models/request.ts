import type { ModelRequest } from "@quasit/driver-inference";

import type { ModelAsk } from "../frames/model.js";

/** Told of each request of one invocation in turn, answers what it asks that the one before it did not. */
export function newInEach() {
  // As texts, so that the order of names is compared too.
  let before = { head: "", messages: [] as string[] };
  return ({ attempt, provider, model, summary, messages, ...head }: ModelRequest, retry: ModelAsk["retry"]) => {
    const texts = { head: JSON.stringify(head), messages: messages.map(message => JSON.stringify(message)) };
    const differs = texts.messages.findIndex((message, index) => message !== before.messages[index]);
    const kept = differs < 0 ? messages.length : differs;
    const isNewHead = texts.head !== before.head;
    before = texts;
    const place = { attempt, provider, model, summary, ...(retry && { retry }) };
    return { ...place, ...(isNewHead && { head }), kept, messages: messages.slice(kept) } as ModelAsk;
  };
}
