/** The most characters of a key's name, each a byte, which a sealed string's ceiling counts. */
export const maxKeyNameLength = 64;

/** What a key may be called. A sealed string carries the name in the clear, so it must not be a secret itself. */
const keyIdRule = new RegExp(`^[A-Za-z0-9_-]{1,${String(maxKeyNameLength)}}$`);

/**
 * The journal's keys, each 32 bytes, by name: the `current` one, which seals, and older ones, which only open what they
 * sealed. The keys are private to the ring, so printing or serializing it shows none.
 */
export class KeyRing {
  readonly #keys = new Map<string, Buffer>();

  constructor(
    readonly current: string,
    keys: Readonly<Record<string, Uint8Array>>,
  ) {
    for (const [id, key] of Object.entries(keys)) {
      if (!keyIdRule.test(id)) {
        throw new Error("A journal key's name is not 1 to 64 of A-Z, a-z, 0-9, _ and -");
      }
      if (key.length !== 32) {
        throw new Error("A journal key is not 32 bytes");
      }
      // Copied, so a caller that later clears or reuses its buffer does not change the key.
      this.#keys.set(id, Buffer.from(key));
    }
    if (!this.#keys.has(current)) {
      throw new Error("The current journal key is not in the ring");
    }
  }

  key(id: string) {
    return this.#keys.get(id);
  }
}
