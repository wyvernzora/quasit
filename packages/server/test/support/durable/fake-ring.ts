import { KeyRing } from "../../../src/durable/key-ring.js";
import { fakeKey } from "../fake-key.js";

export const fakeRing = new KeyRing("fake-new", { "fake-old": fakeKey(1), "fake-new": fakeKey(2) });

/** The ring as it was before `fake-new` was added. */
export const olderRing = new KeyRing("fake-old", { "fake-old": fakeKey(1) });
