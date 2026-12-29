import { KeyRing } from "../../../dist/durable/key-ring.js";
import { fakeKey } from "../fake-key.ts";

/** The ring of runs that a process of its own may evaluate, so it is the built one. */
export const builtRing = new KeyRing("fake", { fake: fakeKey(1) });
